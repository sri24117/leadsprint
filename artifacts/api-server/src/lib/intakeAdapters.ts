/**
 * Native payload adapters for the lead sources and CRMs US SMBs actually use:
 *   - Meta Lead Ads (Graph API / Zapier / Make field_data)
 *   - Google Local Services Ads (LSA)
 *   - HubSpot (CRM webhooks / workflows)
 *   - Follow Up Boss (real estate CRM webhooks)
 *   - ServiceTitan & Housecall Pro (home services dispatch webhooks)
 *   - Zapier / Make / standard LeadSprint JSON
 *
 * Security & compliance rule: adapters ONLY normalize contact/job metadata and
 * never fabricate TCPA consent. Consent status and evidence are still enforced
 * strictly by resolveIntakeConsent() in routes/webhooks.ts.
 */

function str(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function asObj(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function extractMetaFieldData(body: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const fields = body.field_data;
  if (!Array.isArray(fields)) return out;
  for (const item of fields) {
    const obj = asObj(item);
    const name = str(obj?.name)?.toLowerCase();
    const values = obj?.values;
    const first = Array.isArray(values) ? str(values[0]) : str(obj?.value);
    if (name && first) {
      out[name] = first;
    }
  }
  return out;
}

function mergeDetails(
  existing: unknown,
  extras: Record<string, string | number | boolean | undefined>,
): Record<string, unknown> | undefined {
  const base = asObj(existing) ? { ...(existing as Record<string, unknown>) } : {};
  let added = false;
  for (const [k, v] of Object.entries(extras)) {
    if (v !== undefined && base[k] === undefined) {
      base[k] = v;
      added = true;
    }
  }
  return Object.keys(base).length > 0 || added ? base : undefined;
}

/**
 * Normalizes native CRM / ad-platform payloads into the canonical LeadSprint
 * intake shape without losing or overriding any explicit canonical fields.
 */
export function normalizeIntakePayload(raw: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...raw };
  const sourceHint = (str(raw.source) ?? str(raw.provider) ?? "").toLowerCase();

  // 1. Meta Lead Ads (`field_data` array)
  if (sourceHint === "meta_lead_ads" || Array.isArray(raw.field_data)) {
    const fields = extractMetaFieldData(raw);
    const fullName =
      str(raw.name) ??
      fields.full_name ??
      [fields.first_name, fields.last_name].filter(Boolean).join(" ").trim();
    if (fullName && !result.name) result.name = fullName;
    if (!result.phone) result.phone = fields.phone_number ?? fields.phone;
    if (!result.email) result.email = fields.email;
    if (!result.form_id) result.form_id = str(raw.form_id) ?? str(raw.leadgen_id);
    if (!result.source) result.source = "meta_lead_ads";
    const zip = fields.zip_code ?? fields.postal_code ?? fields.zip;
    const problem = fields.problem ?? fields.issue ?? fields.service_needed ?? fields.comments;
    const serviceType = fields.service_type ?? fields.service;
    const details = mergeDetails(result.details, { zip, problem, service_type: serviceType });
    if (details) result.details = details;
  }

  // 2. Google Local Services Ads (LSA)
  if (sourceHint === "google_lsa" || raw.customer_name || raw.job_type) {
    if (!result.source) result.source = "google_lsa";
    if (!result.name) result.name = str(raw.customer_name);
    if (!result.phone) result.phone = str(raw.phone_number);
    if (!result.event_id && str(raw.lead_id)) result.event_id = `lsa_${str(raw.lead_id)}`;
    const details = mergeDetails(result.details, {
      zip: str(raw.postal_code) ?? str(raw.zip_code),
      service_type: str(raw.job_type) ?? str(raw.category_id),
      problem: str(raw.notes) ?? str(raw.job_description),
    });
    if (details) result.details = details;
  }

  // 3. HubSpot workflow / CRM webhook (`properties` object)
  const hsProps = asObj(raw.properties);
  if (sourceHint === "hubspot" || hsProps) {
    if (!result.source) result.source = "hubspot";
    const fullName = [str(hsProps?.firstname), str(hsProps?.lastname)].filter(Boolean).join(" ").trim();
    if (!result.name && fullName) result.name = fullName;
    if (!result.phone) result.phone = str(hsProps?.phone) ?? str(hsProps?.mobilephone);
    if (!result.email) result.email = str(hsProps?.email);
    if (!result.location) result.location = str(hsProps?.city) ?? str(hsProps?.state);
    if (!result.event_id && (str(raw.objectId) || str(hsProps?.hs_object_id))) {
      result.event_id = `hubspot_${str(raw.objectId) ?? str(hsProps?.hs_object_id)}`;
    }
    const details = mergeDetails(result.details, {
      zip: str(hsProps?.zip),
      problem: str(hsProps?.message) ?? str(hsProps?.notes),
    });
    if (details) result.details = details;
  }

  // 4. Follow Up Boss (Real Estate CRM — `person` + `property`)
  const fubPerson = asObj(raw.person);
  const fubProperty = asObj(raw.property);
  if (sourceHint === "follow_up_boss" || fubPerson) {
    if (!result.source) result.source = "follow_up_boss";
    const personName =
      str(fubPerson?.name) ??
      [str(fubPerson?.firstName), str(fubPerson?.lastName)].filter(Boolean).join(" ").trim();
    if (!result.name && personName) result.name = personName;
    const phones = Array.isArray(fubPerson?.phones) ? fubPerson.phones : [];
    const firstPhone = asObj(phones[0]);
    if (!result.phone) result.phone = str(firstPhone?.value) ?? str(fubPerson?.phone);
    const emails = Array.isArray(fubPerson?.emails) ? fubPerson.emails : [];
    const firstEmail = asObj(emails[0]);
    if (!result.email) result.email = str(firstEmail?.value) ?? str(fubPerson?.email);
    if (!result.property_type) result.property_type = str(fubProperty?.type);
    if (!result.location) {
      result.location =
        [str(fubProperty?.street), str(fubProperty?.city)].filter(Boolean).join(", ") ||
        str(fubProperty?.city);
    }
    if (!result.budget_label && (fubProperty?.price !== undefined && fubProperty?.price !== null)) {
      result.budget_label = `$${String(fubProperty.price)}`;
    }
    if (!result.campaign) result.campaign = str(raw.campaign) ?? str(raw.sourceUrl);
  }

  // 5. ServiceTitan & Housecall Pro (`customer` + `address` / `location`)
  const customer = asObj(raw.customer);
  const addr = asObj(raw.address) ?? asObj(raw.location);
  if (
    sourceHint === "servicetitan" ||
    sourceHint === "housecall_pro" ||
    customer
  ) {
    if (!result.source) {
      result.source = raw.work_description || customer?.mobile_number ? "housecall_pro" : "servicetitan";
    }
    const custName =
      str(customer?.name) ??
      [str(customer?.first_name), str(customer?.last_name)].filter(Boolean).join(" ").trim();
    if (!result.name && custName) result.name = custName;
    if (!result.phone) {
      result.phone =
        str(customer?.mobile_number) ??
        str(customer?.phone) ??
        str(customer?.home_number);
    }
    if (!result.email) result.email = str(customer?.email);
    const details = mergeDetails(result.details, {
      zip: str(addr?.zip) ?? str(addr?.postal_code),
      address: [str(addr?.street), str(addr?.city)].filter(Boolean).join(", ") || undefined,
      service_type: str(raw.jobType) ?? str(raw.job_type) ?? str(raw.service_type),
      problem: str(raw.summary) ?? str(raw.work_description) ?? str(raw.description),
    });
    if (details) result.details = details;
  }

  // Generic first_name / last_name convenience fallback (Zapier / Make)
  if (!result.name) {
    const combined = [str(raw.first_name), str(raw.last_name)].filter(Boolean).join(" ").trim();
    if (combined) result.name = combined;
  }
  if (!result.phone && str(raw.phone_number)) {
    result.phone = str(raw.phone_number);
  }

  return result;
}
