import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Loader2,
  Mail,
  Shield,
  Trash2,
  UserPlus,
  UsersRound,
  XCircle,
} from "lucide-react";
import {
  getGetTeamQueryKey,
  useGetTeam,
  useInviteTeamMember,
  useRemoveTeamMember,
  useRevokeTeamInvitation,
  useUpdateTeamMemberRole,
  type InviteTeamMemberInputRole,
  type UpdateTeamMemberRoleInputRole,
} from "@workspace/api-client-react";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Section,
  Select,
  Skeleton,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  formatDate,
  initials,
} from "@/components/common";

function errorMessage(err: unknown, fallback: string): string {
  return (
    (err as { data?: { error?: string }; message?: string })?.data?.error ||
    (err as { message?: string })?.message ||
    fallback
  );
}

const ROLE_DESCRIPTIONS: Record<string, string> = {
  owner: "Full workspace control, billing, roles, and webhook secrets.",
  admin: "Manage business settings, billing caps, webhook secrets, and team access.",
  operator: "Work leads, place/retry calls, book appointments, and resolve messages.",
  viewer: "Read-only access to leads, call history, transcripts, and reports.",
};

export default function TeamsPage() {
  const queryClient = useQueryClient();
  const team = useGetTeam();
  const inviteMember = useInviteTeamMember();
  const revokeInvitation = useRevokeTeamInvitation();
  const updateMemberRole = useUpdateTeamMemberRole();
  const removeMember = useRemoveTeamMember();

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<InviteTeamMemberInputRole>("operator");
  const [notice, setNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  if (team.isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Manage" title="Team & Roles" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (team.isError || !team.data) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Manage" title="Team & Roles" />
        <ErrorState retry={() => team.refetch()} />
      </div>
    );
  }

  const { members, invitations, current_user_role, business_name, clerk_org_id } = team.data;
  const canManageTeam = current_user_role === "owner" || current_user_role === "admin";
  const isOwner = current_user_role === "owner";

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: getGetTeamQueryKey() });
  };

  const handleInvite = (event: FormEvent) => {
    event.preventDefault();
    setNotice(null);
    setErrorBanner(null);
    const email = inviteEmail.trim();
    if (!email) {
      setErrorBanner("Enter a teammate email address to send an invitation.");
      return;
    }
    inviteMember.mutate(
      { data: { email, role: inviteRole } },
      {
        onSuccess: (created) => {
          setInviteEmail("");
          setNotice(
            `Invitation recorded for ${created.email} (${created.role}). They will join ${business_name} automatically when they sign in with that email.`,
          );
          invalidate();
        },
        onError: (err) => {
          setErrorBanner(errorMessage(err, "Could not create team invitation."));
        },
      },
    );
  };

  const handleRoleChange = (memberId: string, role: UpdateTeamMemberRoleInputRole) => {
    setNotice(null);
    setErrorBanner(null);
    setBusyId(memberId);
    updateMemberRole.mutate(
      { id: memberId, data: { role } },
      {
        onSuccess: (updated) => {
          setNotice(`Updated ${updated.name}'s role to ${updated.role}.`);
          invalidate();
        },
        onError: (err) => {
          setErrorBanner(errorMessage(err, "Could not update member role."));
        },
        onSettled: () => setBusyId(null),
      },
    );
  };

  const handleRemoveMember = (memberId: string, memberName: string) => {
    setNotice(null);
    setErrorBanner(null);
    setBusyId(memberId);
    removeMember.mutate(
      { id: memberId },
      {
        onSuccess: () => {
          setNotice(`Removed ${memberName} from ${business_name}.`);
          invalidate();
        },
        onError: (err) => {
          setErrorBanner(errorMessage(err, "Could not remove team member."));
        },
        onSettled: () => setBusyId(null),
      },
    );
  };

  const handleRevokeInvite = (invitationId: string, email: string) => {
    setNotice(null);
    setErrorBanner(null);
    setBusyId(invitationId);
    revokeInvitation.mutate(
      { id: invitationId },
      {
        onSuccess: () => {
          setNotice(`Revoked invitation for ${email}.`);
          invalidate();
        },
        onError: (err) => {
          setErrorBanner(errorMessage(err, "Could not revoke invitation."));
        },
        onSettled: () => setBusyId(null),
      },
    );
  };

  return (
    <div className="animate-rise-in space-y-6">
      <PageHeader
        eyebrow="Manage"
        title="Team & Roles"
        description={`Workspace access control for ${business_name}. Your role: ${current_user_role}.`}
        action={
          clerk_org_id ? (
            <StatusBadge status="success" label={`Clerk Org linked (${clerk_org_id.slice(0, 12)}…)`} />
          ) : (
            <Badge>Email invites + Clerk Orgs ready</Badge>
          )
        }
      />

      {errorBanner && (
        <p
          role="alert"
          className="rounded-lg border border-[hsl(var(--destructive))/0.4] bg-[hsl(var(--destructive))/0.08] px-4 py-3 text-sm text-[hsl(var(--destructive))]"
          data-testid="text-team-error"
        >
          {errorBanner}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-[hsl(var(--success))/0.35] bg-[hsl(var(--success))/0.08] px-4 py-3 text-sm text-[hsl(var(--success))]"
          data-testid="text-team-notice"
        >
          <CheckCircle2 size={15} className="shrink-0" />
          <span>{notice}</span>
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(["owner", "admin", "operator", "viewer"] as const).map((role) => (
          <div
            key={role}
            className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[hsl(var(--foreground))]">
                {role}
              </span>
              <Shield size={14} className="text-[hsl(var(--primary))]" />
            </div>
            <p className="mt-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
              {ROLE_DESCRIPTIONS[role]}
            </p>
          </div>
        ))}
      </div>

      {canManageTeam && (
        <Section
          title="Invite teammate"
          description="Invited teammates join this workspace automatically on their first sign-in with the matching email address (or via Clerk Organizations)."
        >
          <form onSubmit={handleInvite} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1 space-y-1.5">
              <label className="block text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                Teammate email
              </label>
              <Input
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.com"
                className="w-full"
                data-testid="input-invite-email"
              />
            </div>
            <div className="w-full space-y-1.5 sm:w-44">
              <label className="block text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                Role
              </label>
              <Select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as InviteTeamMemberInputRole)}
                className="w-full"
                data-testid="select-invite-role"
              >
                <option value="operator">Operator</option>
                <option value="admin">Admin</option>
                <option value="viewer">Viewer</option>
              </Select>
            </div>
            <Button
              type="submit"
              variant="primary"
              disabled={inviteMember.isPending}
              data-testid="button-send-invite"
            >
              {inviteMember.isPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <UserPlus size={14} />
              )}
              {inviteMember.isPending ? "Inviting…" : "Invite member"}
            </Button>
          </form>
        </Section>
      )}

      <Section
        title="Active workspace members"
        description="Everyone with access to this workspace and their server-enforced permission role."
      >
        <div className="mt-4">
          {members.length === 0 ? (
            <EmptyState
              icon={UsersRound}
              title="No workspace members"
              description="Invite teammates to collaborate on leads, calls, and appointments."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Member</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Last sign-in</TableHead>
                  {canManageTeam && <TableHead className="text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map((member) => {
                  const isBusy = busyId === member.id;
                  const canEditRole =
                    canManageTeam && !(member.role === "owner" && !isOwner);
                  const canRemove =
                    canManageTeam && !member.is_current_user && member.role !== "owner";
                  return (
                    <TableRow key={member.id} data-testid={`row-member-${member.id}`}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--muted))] font-mono text-xs font-bold text-[hsl(var(--foreground))]">
                            {initials(member.name)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="truncate font-semibold text-[hsl(var(--foreground))]">
                                {member.name}
                              </p>
                              {member.is_current_user && <Badge>You</Badge>}
                            </div>
                            <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">
                              {member.email}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        {canEditRole ? (
                          <Select
                            value={member.role}
                            disabled={isBusy}
                            onChange={(e) =>
                              handleRoleChange(
                                member.id,
                                e.target.value as UpdateTeamMemberRoleInputRole,
                              )
                            }
                            className="w-36"
                            data-testid={`select-member-role-${member.id}`}
                          >
                            {isOwner && <option value="owner">Owner</option>}
                            <option value="admin">Admin</option>
                            <option value="operator">Operator</option>
                            <option value="viewer">Viewer</option>
                          </Select>
                        ) : (
                          <Badge>{member.role}</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-[hsl(var(--muted-foreground))]">
                        {member.last_login_at ? formatDate(member.last_login_at) : "Never"}
                      </TableCell>
                      {canManageTeam && (
                        <TableCell className="text-right">
                          {canRemove ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="quiet"
                              disabled={isBusy}
                              onClick={() => handleRemoveMember(member.id, member.name)}
                              className="text-[hsl(var(--destructive))] hover:text-[hsl(var(--destructive))]"
                              data-testid={`button-remove-member-${member.id}`}
                            >
                              {isBusy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                              Remove
                            </Button>
                          ) : (
                            <span className="text-xs text-[hsl(var(--muted-foreground))]">—</span>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
      </Section>

      <Section
        title="Invitations"
        description="Pending and historical workspace invitations."
      >
        <div className="mt-4">
          {invitations.length === 0 ? (
            <EmptyState
              icon={Mail}
              title="No invitations yet"
              description="Invite admins, operators, or read-only viewers using the form above."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Email</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Invited by</TableHead>
                  <TableHead>Sent</TableHead>
                  {canManageTeam && <TableHead className="text-right">Action</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {invitations.map((inv) => {
                  const isBusy = busyId === inv.id;
                  return (
                    <TableRow key={inv.id} data-testid={`row-invitation-${inv.id}`}>
                      <TableCell className="font-medium">{inv.email}</TableCell>
                      <TableCell>
                        <Badge>{inv.role}</Badge>
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          status={
                            inv.status === "accepted"
                              ? "success"
                              : inv.status === "revoked"
                                ? "danger"
                                : "warning"
                          }
                          label={inv.status}
                        />
                      </TableCell>
                      <TableCell className="text-xs text-[hsl(var(--muted-foreground))]">
                        {inv.invited_by}
                      </TableCell>
                      <TableCell className="text-xs text-[hsl(var(--muted-foreground))]">
                        {formatDate(inv.created_at)}
                      </TableCell>
                      {canManageTeam && (
                        <TableCell className="text-right">
                          {inv.status === "pending" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="quiet"
                              disabled={isBusy}
                              onClick={() => handleRevokeInvite(inv.id, inv.email)}
                              data-testid={`button-revoke-invitation-${inv.id}`}
                            >
                              {isBusy ? <Loader2 size={13} className="animate-spin" /> : <XCircle size={13} />}
                              Revoke
                            </Button>
                          ) : (
                            <span className="text-xs text-[hsl(var(--muted-foreground))]">—</span>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
      </Section>
    </div>
  );
}
