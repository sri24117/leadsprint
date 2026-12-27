import type { NextFunction, Request, Response } from "express";
import { getAuth } from "@clerk/express";
import { and, eq, sql } from "drizzle-orm";
import {
  businessMembershipsTable,
  db,
  businessesTable,
  usersTable,
  usageTable,
  workspaceInvitationsTable,
} from "@workspace/db";
import { hasStripeConfig } from "../lib/stripe";

export type WorkspaceRole = "owner" | "admin" | "operator" | "viewer";

declare global {
  namespace Express {
    interface Request {
      leadSprintUserId?: string;
      leadSprintBusinessId?: string;
      leadSprintUserRole?: WorkspaceRole;
    }
  }
}

export function normalizeRole(raw: string | null | undefined): WorkspaceRole {
  if (raw === "owner" || raw === "admin" || raw === "operator" || raw === "viewer") {
    return raw;
  }
  return "operator";
}

function mapClerkOrgRole(raw: string | undefined): WorkspaceRole {
  if (!raw) return "operator";
  const normalized = raw.toLowerCase();
  if (normalized.includes("owner")) return "owner";
  if (normalized.includes("admin")) return "admin";
  if (normalized.includes("viewer") || normalized.includes("readonly")) return "viewer";
  return "operator";
}

function claimString(
  claims: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const value = claims?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const auth = getAuth(req);
  const userId =
    auth?.userId ??
    claimString(auth?.sessionClaims ?? undefined, "userId");
  if (!userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const claims = auth.sessionClaims as Record<string, unknown> | undefined;
  const email = (
    claimString(claims, "email") ??
    claimString(claims, "email_address") ??
    `${userId}@clerk.local`
  ).toLowerCase();
  const name =
    claimString(claims, "name") ??
    claimString(claims, "given_name") ??
    email.split("@")[0] ??
    "Operator";

  const orgId =
    (auth as { orgId?: string | null })?.orgId ??
    claimString(claims, "org_id");
  const orgRole =
    (auth as { orgRole?: string | null })?.orgRole ??
    claimString(claims, "org_role");

  let [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  // If the signed-in Clerk session belongs to a Clerk Organization, bind/resolve
  // the shared business workspace for that organization.
  if (orgId) {
    const orgBusinessId = `business_org_${orgId}`;
    let [orgBusiness] = await db
      .select()
      .from(businessesTable)
      .where(eq(businessesTable.clerkOrgId, orgId))
      .limit(1);

    if (!orgBusiness) {
      const [createdOrg] = await db
        .insert(businessesTable)
        .values({
          id: orgBusinessId,
          clerkOrgId: orgId,
          name: claimString(claims, "org_slug") || "Team workspace",
          market: "US",
          timezone: "America/New_York",
          phoneNumber: "",
          transferNumber: "",
          projectName: "Configure your first campaign",
          approvedFaq: "",
          qualificationQuestions: [],
          billingStatus: hasStripeConfig() ? "trialing" : "active",
          escalationRules:
            "Transfer questions outside approved business information to a human.",
        })
        .onConflictDoNothing()
        .returning();
      orgBusiness = createdOrg;
      if (!orgBusiness) {
        [orgBusiness] = await db
          .select()
          .from(businessesTable)
          .where(eq(businessesTable.clerkOrgId, orgId))
          .limit(1);
      }
      if (orgBusiness) {
        const now = new Date();
        const usageRowId = `usage_${orgBusiness.id}_${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
        await db
          .insert(usageTable)
          .values({
            id: usageRowId,
            businessId: orgBusiness.id,
            periodStart: new Date(now.getFullYear(), now.getMonth(), 1),
            periodEnd: new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59),
          })
          .onConflictDoNothing();
      }
    }

    if (orgBusiness) {
      const resolvedOrgRole = mapClerkOrgRole(orgRole ?? undefined);
      if (!user) {
        [user] = await db
          .insert(usersTable)
          .values({
            id: userId,
            businessId: orgBusiness.id,
            name,
            email,
            role: resolvedOrgRole,
            lastLoginAt: new Date(),
          })
          .onConflictDoNothing()
          .returning();
      } else {
        [user] = await db
          .update(usersTable)
          .set({
            businessId: orgBusiness.id,
            role: user.businessId === orgBusiness.id ? user.role : resolvedOrgRole,
            lastLoginAt: new Date(),
            name,
            email,
          })
          .where(eq(usersTable.id, userId))
          .returning();
      }
    }
  }

  if (!user) {
    // Check if this email has a pending workspace invitation before creating a brand-new solo workspace.
    const [pendingInvite] = await db
      .select()
      .from(workspaceInvitationsTable)
      .where(
        and(
          sql`lower(${workspaceInvitationsTable.email}) = ${email}`,
          eq(workspaceInvitationsTable.status, "pending"),
        ),
      )
      .limit(1);

    if (pendingInvite) {
      [user] = await db
        .insert(usersTable)
        .values({
          id: userId,
          businessId: pendingInvite.businessId,
          name,
          email,
          role: normalizeRole(pendingInvite.role),
          lastLoginAt: new Date(),
        })
        .onConflictDoNothing()
        .returning();
      if (user) {
        await db
          .update(workspaceInvitationsTable)
          .set({ status: "accepted", acceptedAt: new Date() })
          .where(eq(workspaceInvitationsTable.id, pendingInvite.id));
      }
    }
  }

  if (!user) {
    const businessId = `business_${userId}`;
    const [business] = await db
      .insert(businessesTable)
      .values({
        id: businessId,
        name: "New LeadSprint workspace",
        market: "US",
        timezone: "America/New_York",
        phoneNumber: "",
        transferNumber: "",
        projectName: "Configure your first campaign",
        approvedFaq: "",
        qualificationQuestions: [],
        billingStatus: hasStripeConfig() ? "trialing" : "active",
        escalationRules:
          "Transfer questions outside approved business information to a human.",
      })
      .onConflictDoNothing()
      .returning();

    if (!business) {
      [user] = await db
        .select()
        .from(usersTable)
        .where(and(eq(usersTable.id, userId), eq(usersTable.businessId, businessId)))
        .limit(1);
    } else {
      [user] = await db
        .insert(usersTable)
        .values({
          id: userId,
          businessId,
          name,
          email,
          role: "owner",
          lastLoginAt: new Date(),
        })
        .onConflictDoNothing()
        .returning();
      const now = new Date();
      const usageRowId = `usage_${businessId}_${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      await db
        .insert(usageTable)
        .values({
          id: usageRowId,
          businessId,
          periodStart: new Date(now.getFullYear(), now.getMonth(), 1),
          periodEnd: new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59),
        })
        .onConflictDoNothing();
    }
  } else if (!orgId) {
    [user] = await db
      .update(usersTable)
      .set({ lastLoginAt: new Date(), name, email })
      .where(eq(usersTable.id, userId))
      .returning();
  }

  if (!user) {
    res.status(503).json({ error: "Operator workspace is not ready" });
    return;
  }

  const resolved = await resolveVerifiedBusinessForUser({
    userId: user.id,
    defaultBusinessId: user.businessId,
    defaultRole: normalizeRole(user.role),
    requestedBusinessId: req.header("x-business-id")?.trim() || undefined,
  });

  req.leadSprintUserId = user.id;
  req.leadSprintBusinessId = resolved.businessId;
  req.leadSprintUserRole = resolved.role;
  next();
}

export async function resolveVerifiedBusinessForUser(input: {
  userId: string;
  defaultBusinessId: string;
  defaultRole: WorkspaceRole;
  requestedBusinessId?: string;
}): Promise<{ businessId: string; role: WorkspaceRole }> {
  const requested = input.requestedBusinessId?.trim();
  if (!requested || requested === input.defaultBusinessId) {
    return { businessId: input.defaultBusinessId, role: input.defaultRole };
  }
  try {
    const [membership] = await db
      .select({
        businessId: businessMembershipsTable.businessId,
        role: businessMembershipsTable.role,
      })
      .from(businessMembershipsTable)
      .where(
        and(
          eq(businessMembershipsTable.userId, input.userId),
          eq(businessMembershipsTable.businessId, requested),
        ),
      )
      .limit(1);
    if (membership) {
      return {
        businessId: membership.businessId,
        role: normalizeRole(membership.role),
      };
    }
  } catch {
    // Fall back safely to default workspace if memberships lookup fails
  }
  return { businessId: input.defaultBusinessId, role: input.defaultRole };
}