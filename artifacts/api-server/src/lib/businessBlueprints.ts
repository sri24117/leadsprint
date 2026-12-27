export type AgentRoleType =
  | "speed_to_lead"
  | "after_hours_dispatch"
  | "reactivation"
  | "appointment_reminder"
  | "inbound_receptionist";

export type AgentProvider =
  | "retell"
  | "vapi"
  | "elevenlabs"
  | "bland"
  | "twilio";

export type IntegrationCategory =
  | "voice_agent"
  | "calendar"
  | "crm"
  | "lead_source"
  | "automation";

export interface AgentTemplateDefinition {
  template_key: string;
  name: string;
  role_type: AgentRoleType;
  provider: AgentProvider;
  verticals: string[];
  summary: string;
  voice_id: string;
  language: string;
  routing_sources: string[];
  greeting_script: string;
  system_prompt: string;
  qualification_questions: string[];
  escalation_trigger: string;
  max_attempts: number;
}

export interface BusinessBlueprint {
  key: string;
  label: string;
  vertical: "real_estate" | "home_services";
  tagline: string;
  default_project_name: string;
  default_services: string[];
  default_faq: string;
  default_qualification_questions: string[];
  default_escalation_rules: string;
  default_pricing_policy: string;
  default_quiet_hours: string;
  recommended_integrations: string[];
  starter_agents: string[];
}

export interface IntegrationCatalogItem {
  provider_key: string;
  display_name: string;
  category: IntegrationCategory;
  direction: "inbound" | "outbound" | "bidirectional";
  vertical_hint: string;
  description: string;
  supports_secret: boolean;
  supports_webhook_url: boolean;
  supports_account_id: boolean;
  account_id_label: string;
  account_id_placeholder: string;
  secret_label: string;
  docs_hint: string;
}

export const AGENT_TEMPLATES: AgentTemplateDefinition[] = [
  {
    template_key: "re_speed_to_lead",
    name: "Buyer & Seller Speed-to-Lead Qualifier",
    role_type: "speed_to_lead",
    provider: "retell",
    verticals: ["real_estate", "real_estate_team"],
    summary: "Calls new Zillow, Meta, and portal enquiries within 60 seconds, qualifies budget & timeline, and books a private showing.",
    voice_id: "11labs-Adrian",
    language: "en-US",
    routing_sources: ["zillow", "meta_lead_ads", "follow_up_boss", "website"],
    greeting_script:
      "Hi {{lead_name}}, this is the AI assistant calling on behalf of {{business_name}} about your enquiry. Just so you know, this call may be recorded. Do you have a quick minute?",
    system_prompt:
      "Qualify the buyer or seller warmly using only the approved brokerage FAQ. Confirm target neighborhood, budget range, financing status, and move-in timeline. Book a showing via the calendar tool when qualified, or transfer to the live desk for legal, fair-housing, or pricing negotiation questions.",
    qualification_questions: [
      "Which neighborhood or property type are you focusing on?",
      "What target budget range are you comfortable with?",
      "Are you pre-approved or planning to pay cash?",
      "What is your ideal move-in timeline?",
    ],
    escalation_trigger: "Transfer immediately on fair-housing, legal, appraisal, or custom commission questions.",
    max_attempts: 2,
  },
  {
    template_key: "hs_speed_to_lead",
    name: "60-Second Service Dispatch Qualifier",
    role_type: "speed_to_lead",
    provider: "retell",
    verticals: ["home_services", "hvac_plumbing", "roofing_solar"],
    summary: "Responds to Google LSA, Meta, and ServiceTitan leads in under 60 seconds, checks ZIP coverage, and books a technician slot.",
    voice_id: "11labs-Maya",
    language: "en-US",
    routing_sources: ["google_lsa", "meta_lead_ads", "servicetitan", "housecall_pro"],
    greeting_script:
      "Hi {{lead_name}}, this is the automated dispatch assistant for {{business_name}} calling about your service request. This call is recorded for quality. Is now a good moment to confirm your address and get a technician on the calendar?",
    system_prompt:
      "Confirm the caller's service issue, ZIP code, and property type. Check service-area eligibility first. Quote only the approved diagnostic fee policy and book the earliest available visit via Cal.com.",
    qualification_questions: [
      "What issue are you experiencing right now?",
      "What is the 5-digit ZIP code for the service address?",
      "Is this a residential home or commercial property?",
      "Would morning or afternoon work better for a technician visit?",
    ],
    escalation_trigger: "Transfer immediately for active gas leaks, electrical sparks, flooding, or carbon monoxide alarms.",
    max_attempts: 2,
  },
  {
    template_key: "hs_after_hours_emergency",
    name: "After-Hours Emergency Triage Agent",
    role_type: "after_hours_dispatch",
    provider: "retell",
    verticals: ["home_services", "hvac_plumbing", "dental_medspa"],
    summary: "Triages urgent evening and weekend requests, captures safety details, alerts the on-call manager, and warm-transfers emergencies.",
    voice_id: "11labs-Brian",
    language: "en-US",
    routing_sources: ["emergency_web", "google_lsa", "servicetitan"],
    greeting_script:
      "Hi {{lead_name}}, this is the after-hours AI dispatch line for {{business_name}}. This call is recorded. Are you experiencing an urgent issue that needs an on-call specialist right away?",
    system_prompt:
      "Assess urgency within the first 20 seconds. For safety emergencies (gas smell, flooding, exposed wiring, no heat in freezing weather), prioritize live transfer to the on-call number and capture address + callback phone immediately. Never give DIY repair or safety instructions.",
    qualification_questions: [
      "Is anyone in immediate danger or is water/gas actively leaking?",
      "What is your exact street address and gate code if any?",
      "What is the best callback number if we get disconnected?",
    ],
    escalation_trigger: "Always warm-transfer verified emergencies to the on-call transfer number and email the dispatch alert address.",
    max_attempts: 3,
  },
  {
    template_key: "clinic_patient_concierge",
    name: "New Patient & Consultation Concierge",
    role_type: "inbound_receptionist",
    provider: "vapi",
    verticals: ["home_services", "dental_medspa"],
    summary: "Qualifies dental, cosmetic, and medspa inquiries, confirms treatment interest & insurance/self-pay preference, and schedules consultations.",
    voice_id: "11labs-Rachel",
    language: "en-US",
    routing_sources: ["meta_lead_ads", "website", "zapier_make"],
    greeting_script:
      "Hello {{lead_name}}, this is the AI scheduling concierge for {{business_name}}. This call may be recorded. I'm following up on your consultation request — how can we help you today?",
    system_prompt:
      "Collect appointment preferences, treatment interest, and new-patient status without providing medical advice or diagnosing symptoms. Book verified consultation slots and transfer clinical questions to the front desk.",
    qualification_questions: [
      "Which treatment or consultation are you interested in?",
      "Are you a new or returning patient with our practice?",
      "Do you prefer weekday mornings or late afternoons?",
    ],
    escalation_trigger: "Never provide clinical advice or discuss protected health diagnoses; transfer clinical or billing questions to staff.",
    max_attempts: 2,
  },
  {
    template_key: "legal_intake_qualifier",
    name: "Case Evaluation & Legal Intake Agent",
    role_type: "speed_to_lead",
    provider: "retell",
    verticals: ["real_estate", "legal_intake"],
    summary: "Screens inbound case inquiries for incident date, jurisdiction, and case category, then books an attorney consultation.",
    voice_id: "11labs-Adrian",
    language: "en-US",
    routing_sources: ["google_lsa", "meta_lead_ads", "hubspot", "clio"],
    greeting_script:
      "Hi {{lead_name}}, this is the AI intake coordinator for {{business_name}}. This call is recorded, and speaking with me does not create an attorney-client relationship. May I gather a few details for our intake attorney?",
    system_prompt:
      "Gather structured intake facts only: matter type, state/county, approximate date of incident, and whether another attorney is currently retained. Never give legal advice or promise outcomes. Schedule a free consultation for qualified matters.",
    qualification_questions: [
      "What type of legal matter are you calling about?",
      "In which city and state did this take place?",
      "Approximately when did the incident occur?",
      "Are you currently represented by another firm on this matter?",
    ],
    escalation_trigger: "Transfer or take a priority message for statute-of-limitations deadlines, court dates within 14 days, or legal advice requests.",
    max_attempts: 2,
  },
  {
    template_key: "missed_lead_reactivator",
    name: "Stale Lead & Quote Reactivation Agent",
    role_type: "reactivation",
    provider: "elevenlabs",
    verticals: ["real_estate", "home_services", "auto_dealership", "insurance_agency", "roofing_solar"],
    summary: "Re-engages opted-in leads who requested a quote 7–30 days ago, confirms if they still need help, and books a fresh appointment.",
    voice_id: "11labs-Josh",
    language: "en-US",
    routing_sources: ["hubspot", "gohighlevel", "salesforce", "follow_up_boss"],
    greeting_script:
      "Hi {{lead_name}}, this is the AI assistant checking in from {{business_name}} about the quote you asked for earlier. This call is recorded — are you still looking to move forward or have you already wrapped that up?",
    system_prompt:
      "Be concise and low-pressure. Respect any opt-out or 'not interested' signal immediately and trigger suppression. If the lead is still considering options, confirm updated timeline and book a brief specialist callback.",
    qualification_questions: [
      "Are you still exploring options for your project?",
      "Has your timeline or scope changed since we last heard from you?",
      "Would a quick 10-minute specialist call this week be helpful?",
    ],
    escalation_trigger: "Honor any 'do not call' or 'stop' phrasing immediately; transfer warm buyers who ask for revised quotes.",
    max_attempts: 2,
  },
  {
    template_key: "appointment_confirmation",
    name: "Appointment Reminder & No-Show Recovery",
    role_type: "appointment_reminder",
    provider: "retell",
    verticals: ["real_estate", "home_services", "dental_medspa", "auto_dealership"],
    summary: "Confirms upcoming appointments 24 hours ahead and reschedules cancellations automatically before a slot goes empty.",
    voice_id: "11labs-Maya",
    language: "en-US",
    routing_sources: ["calcom", "calendly", "servicetitan", "gohighlevel"],
    greeting_script:
      "Hi {{lead_name}}, this is the automated scheduling assistant for {{business_name}} confirming your upcoming appointment. This call is recorded — does your scheduled time still work well for you?",
    system_prompt:
      "Confirm attendance clearly. If the customer needs to reschedule, look up the next available slots via the calendar availability tool and rebook cleanly without double-booking.",
    qualification_questions: [
      "Will you still be able to make your scheduled time?",
      "If you need to move it, what day and time window works best?",
    ],
    escalation_trigger: "Transfer to the coordinator if the customer requests an urgent same-hour change or has a special accommodation.",
    max_attempts: 1,
  },
];

export const BUSINESS_BLUEPRINTS: BusinessBlueprint[] = [
  {
    key: "real_estate_team",
    label: "Real Estate Brokerage & Teams",
    vertical: "real_estate",
    tagline: "Buyer & seller speed-to-lead, showing bookings, and Follow Up Boss sync.",
    default_project_name: "Buyer & Seller Lead Desk",
    default_services: ["Condos", "Single-family homes", "Townhomes", "Seller consultations"],
    default_faq:
      "Our licensed brokerage helps buyers and sellers across the metro area with private showings and market consultations. Share only approved office details and transfer legal, lending, or appraisal questions.",
    default_qualification_questions: [
      "What neighborhood or property type are you focusing on?",
      "What is your target budget range?",
      "When are you hoping to move?",
      "Would you like to schedule a showing or buyer consultation?",
    ],
    default_escalation_rules:
      "Do not answer legal, lending, appraisal, or fair-housing questions. Transfer immediately or capture a callback message.",
    default_pricing_policy: "Buyer consultations are complimentary; a licensed agent confirms all transaction terms directly.",
    default_quiet_hours: "21:00–08:00",
    recommended_integrations: ["retell", "calcom", "follow_up_boss", "meta_lead_ads", "hubspot"],
    starter_agents: ["re_speed_to_lead", "missed_lead_reactivator"],
  },
  {
    key: "hvac_plumbing",
    label: "HVAC, Plumbing & Electrical",
    vertical: "home_services",
    tagline: "Sub-60s dispatch, ZIP service-area validation, emergency escalation, and ServiceTitan/Housecall Pro.",
    default_project_name: "24/7 Service Dispatch & Tune-Ups",
    default_services: ["AC repair", "Heating & furnace", "Plumbing repair", "Water heaters", "Electrical panel"],
    default_faq:
      "Our licensed technicians provide same-day HVAC, plumbing, and electrical service across our metro service area. A technician confirms exact repair pricing on site after diagnosis.",
    default_qualification_questions: [
      "What issue are you experiencing right now?",
      "What is your 5-digit service ZIP code?",
      "Is this for a residential home or commercial property?",
      "Would you like the next available morning or afternoon dispatch window?",
    ],
    default_escalation_rules:
      "Never give DIY repair or safety advice. For gas smells, flooding, sparks, or carbon monoxide, transfer immediately to on-call dispatch.",
    default_pricing_policy: "Our diagnostic dispatch visit is $89, credited toward the repair if you approve the work.",
    default_quiet_hours: "21:00–08:00",
    recommended_integrations: ["retell", "calcom", "servicetitan", "google_lsa", "housecall_pro"],
    starter_agents: ["hs_speed_to_lead", "hs_after_hours_emergency"],
  },
  {
    key: "roofing_solar",
    label: "Roofing, Solar & Remodeling",
    vertical: "home_services",
    tagline: "Storm-damage & solar inspection booking with homeowner qualification and quote follow-up.",
    default_project_name: "Free Inspection & Estimate Desk",
    default_services: ["Roof inspection", "Storm damage replacement", "Residential solar", "Kitchen & bath remodel"],
    default_faq:
      "We provide complimentary on-site roof and solar assessments for homeowners in our service area. Project pricing is confirmed in writing after an on-site measurement.",
    default_qualification_questions: [
      "Are you the homeowner for the property?",
      "What is the property ZIP code?",
      "Are you dealing with active storm damage or planning an upgrade?",
      "Which day works best for a complimentary on-site inspection?",
    ],
    default_escalation_rules:
      "Do not give insurance claim coverage guarantees or binding quotes over the phone; transfer to a project estimator.",
    default_pricing_policy: "On-site roof and solar inspections are complimentary with a written estimate provided on visit.",
    default_quiet_hours: "20:30–08:30",
    recommended_integrations: ["retell", "calcom", "gohighlevel", "meta_lead_ads", "jobber"],
    starter_agents: ["hs_speed_to_lead", "missed_lead_reactivator"],
  },
  {
    key: "dental_medspa",
    label: "Dental & MedSpa Clinic",
    vertical: "home_services",
    tagline: "New-patient consultation scheduling, cosmetic inquiries, and no-show reminder recovery.",
    default_project_name: "New Patient & Consultation Concierge",
    default_services: ["Implants & veneers", "Invisalign consultation", "Emergency dental", "Aesthetic treatments"],
    default_faq:
      "Our clinic welcomes new and returning patients for preventive, restorative, and aesthetic consultations. Clinical recommendations are provided in person by our licensed practitioners.",
    default_qualification_questions: [
      "Which treatment or consultation are you looking to book?",
      "Are you a new or returning patient?",
      "Do you prefer weekday morning or late-afternoon appointments?",
    ],
    default_escalation_rules:
      "Never offer medical or dental diagnoses, prescriptions, or insurance coverage guarantees. Transfer clinical questions to the front desk.",
    default_pricing_policy: "New-patient consultations include a personalized treatment plan and transparent cost breakdown before any procedure.",
    default_quiet_hours: "20:00–08:30",
    recommended_integrations: ["vapi", "calcom", "dentrix_nexhealth", "meta_lead_ads", "appointment_confirmation"],
    starter_agents: ["clinic_patient_concierge", "appointment_confirmation"],
  },
  {
    key: "legal_intake",
    label: "Legal Intake & Law Firms",
    vertical: "real_estate",
    tagline: "High-intent case screening, jurisdiction checks, and Clio / HubSpot consultation booking.",
    default_project_name: "Case Evaluation Intake Desk",
    default_services: ["Personal injury", "Family law", "Estate planning", "Employment law"],
    default_faq:
      "Our firm offers confidential initial case evaluations. Speaking with our intake assistant gathers scheduling details and does not establish an attorney-client relationship.",
    default_qualification_questions: [
      "What type of legal matter are you contacting us about?",
      "In which city and state did this matter arise?",
      "Approximately when did the incident occur?",
      "Would you like to book a confidential consultation with our intake team?",
    ],
    default_escalation_rules:
      "Never give legal advice, predict outcomes, or quote settlements. Transfer urgent court deadlines immediately.",
    default_pricing_policy: "Initial case evaluations are confidential; fee structures are explained directly by an attorney.",
    default_quiet_hours: "21:00–08:00",
    recommended_integrations: ["retell", "calcom", "clio", "google_lsa", "hubspot"],
    starter_agents: ["legal_intake_qualifier", "appointment_confirmation"],
  },
  {
    key: "auto_dealership",
    label: "Auto Dealership & Service Bay",
    vertical: "home_services",
    tagline: "Internet BDC speed-to-lead for test drives, trade-ins, and service bay appointments.",
    default_project_name: "Internet BDC & Test Drive Desk",
    default_services: ["New vehicle test drive", "Pre-owned inventory", "Trade-in appraisal", "Service bay appointment"],
    default_faq:
      "Our dealership offers scheduled test drives, trade-in appraisals, and certified service appointments. Financing rates and final out-the-door pricing are confirmed on site.",
    default_qualification_questions: [
      "Which make or model caught your eye?",
      "Are you considering trading in a current vehicle?",
      "When would you like to stop by for a test drive?",
    ],
    default_escalation_rules:
      "Never quote binding APR financing terms or guaranteed trade-in values. Transfer financing questions to the BDC manager.",
    default_pricing_policy: "Test drives and trade-in appraisals are complimentary; financing options are reviewed in person.",
    default_quiet_hours: "20:30–08:30",
    recommended_integrations: ["retell", "calcom", "salesforce", "meta_lead_ads", "gohighlevel"],
    starter_agents: ["missed_lead_reactivator", "appointment_confirmation"],
  },
  {
    key: "insurance_agency",
    label: "Insurance & Financial Advisory",
    vertical: "real_estate",
    tagline: "Policy quote qualification, renewal outreach, and licensed producer warm transfers.",
    default_project_name: "Quote & Producer Transfer Desk",
    default_services: ["Home & auto bundle", "Commercial liability", "Life insurance", "Policy renewal review"],
    default_faq:
      "Our licensed producers compare coverage options across top carriers. Only a licensed producer may bind coverage or provide official policy quotes.",
    default_qualification_questions: [
      "Which type of coverage are you reviewing today?",
      "What ZIP code is the home or business located in?",
      "When does your current policy renew?",
    ],
    default_escalation_rules:
      "Never bind coverage, interpret policy exclusions, or quote exact premiums. Warm-transfer directly to a licensed producer.",
    default_pricing_policy: "Coverage comparisons are complimentary; exact premiums are confirmed by a licensed producer.",
    default_quiet_hours: "20:30–08:30",
    recommended_integrations: ["retell", "calcom", "hubspot", "salesforce", "zapier_make"],
    starter_agents: ["re_speed_to_lead", "missed_lead_reactivator"],
  },
];

export const INTEGRATION_CATALOG: IntegrationCatalogItem[] = [
  // Voice & AI Agents
  {
    provider_key: "retell",
    display_name: "Retell AI Voice",
    category: "voice_agent",
    direction: "bidirectional",
    vertical_hint: "All Businesses",
    description: "Primary low-latency AI voice calling engine with per-business agent IDs, caller IDs, transcripts, and recordings.",
    supports_secret: true,
    supports_webhook_url: false,
    supports_account_id: true,
    account_id_label: "Default Retell Agent ID",
    account_id_placeholder: "agent_7f9a12b...",
    secret_label: "Retell API Key (encrypted)",
    docs_hint: "Syncs directly with per-tenant Telephony Isolation in Settings.",
  },
  {
    provider_key: "vapi",
    display_name: "Vapi Voice AI",
    category: "voice_agent",
    direction: "bidirectional",
    vertical_hint: "Clinics, SaaS & Agencies",
    description: "Connect Vapi assistants and phone numbers for specialized inbound or outbound voice workflows per business.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "Vapi Assistant / Org ID",
    account_id_placeholder: "asst_9812ab...",
    secret_label: "Vapi Private API Key",
    docs_hint: "Bind Vapi assistants to any agent profile in the Agents Studio.",
  },
  {
    provider_key: "elevenlabs",
    display_name: "ElevenLabs Agents",
    category: "voice_agent",
    direction: "bidirectional",
    vertical_hint: "Brand-Voice & Reactivation",
    description: "Attach custom branded ElevenLabs Conversational AI agents and cloned voice profiles per business.",
    supports_secret: true,
    supports_webhook_url: false,
    supports_account_id: true,
    account_id_label: "ElevenLabs Agent ID",
    account_id_placeholder: "el_agent_...",
    secret_label: "ElevenLabs API Key",
    docs_hint: "Ideal for custom brand voice and multilingual follow-up agents.",
  },
  {
    provider_key: "bland",
    display_name: "Bland AI Telephony",
    category: "voice_agent",
    direction: "outbound",
    vertical_hint: "High-Volume Outbound",
    description: "Route high-volume outbound reactivation campaigns through dedicated Bland AI pathways per tenant.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "Bland Pathway ID",
    account_id_placeholder: "pathway_...",
    secret_label: "Bland API Key",
    docs_hint: "Supports pathway routing and post-call webhook callbacks.",
  },
  {
    provider_key: "twilio",
    display_name: "Twilio Voice & SMS",
    category: "voice_agent",
    direction: "bidirectional",
    vertical_hint: "US & Multi-Region",
    description: "Bring per-business dedicated Twilio phone numbers for local presence caller ID and TCPA-compliant SMS confirmations.",
    supports_secret: true,
    supports_webhook_url: false,
    supports_account_id: true,
    account_id_label: "Twilio Account SID",
    account_id_placeholder: "ACxxxxxxxxxxxxxxxx",
    secret_label: "Twilio Auth Token",
    docs_hint: "Isolates outbound numbers and STOP opt-out handling per client.",
  },

  // Calendar & Booking
  {
    provider_key: "calcom",
    display_name: "Cal.com Scheduling",
    category: "calendar",
    direction: "bidirectional",
    vertical_hint: "All Businesses",
    description: "Real-time availability lookup and verified appointment booking directly during live AI phone calls.",
    supports_secret: true,
    supports_webhook_url: false,
    supports_account_id: true,
    account_id_label: "Cal.com Event Type ID",
    account_id_placeholder: "123456",
    secret_label: "Cal.com API Key (encrypted)",
    docs_hint: "Syncs directly with per-tenant Calendar Isolation in Settings.",
  },
  {
    provider_key: "calendly",
    display_name: "Calendly",
    category: "calendar",
    direction: "outbound",
    vertical_hint: "Real Estate, Legal & Advisory",
    description: "Link team scheduling pages and receive booking confirmation webhooks into the Appointments timeline.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "Calendly Event URI / Slug",
    account_id_placeholder: "https://calendly.com/team/consult",
    secret_label: "Calendly Personal Access Token",
    docs_hint: "Use for teams already standardized on Calendly round-robin links.",
  },
  {
    provider_key: "google_calendar",
    display_name: "Google Calendar Sync",
    category: "calendar",
    direction: "bidirectional",
    vertical_hint: "SMBs & Field Teams",
    description: "Sync confirmed bookings and technician/agent availability windows via your calendar webhook bridge.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "Calendar ID",
    account_id_placeholder: "dispatch@company.com",
    secret_label: "Sync Bridge Secret",
    docs_hint: "Prevents double-booking across field calendars.",
  },

  // CRM & Field Service
  {
    provider_key: "hubspot",
    display_name: "HubSpot CRM",
    category: "crm",
    direction: "bidirectional",
    vertical_hint: "Real Estate, Legal & Insurance",
    description: "Ingest HubSpot workflow leads natively and push qualified call outcomes, transcripts, and bookings back via webhook.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "HubSpot Portal ID",
    account_id_placeholder: "44829102",
    secret_label: "HubSpot Private App Token",
    docs_hint: "Native inbound adapter active + optional outbound sync webhook.",
  },
  {
    provider_key: "follow_up_boss",
    display_name: "Follow Up Boss",
    category: "crm",
    direction: "bidirectional",
    vertical_hint: "Real Estate",
    description: "Native parser for Follow Up Boss person + property leads (Zillow, Realtor.com) with outbound call outcome sync.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "FUB System Name / Account",
    account_id_placeholder: "northstar-realty",
    secret_label: "Follow Up Boss API Key",
    docs_hint: "Extracts buyer/seller phone, budget, property type, and campaign automatically.",
  },
  {
    provider_key: "gohighlevel",
    display_name: "GoHighLevel (GHL)",
    category: "crm",
    direction: "bidirectional",
    vertical_hint: "Agencies & Multi-Location SMBs",
    description: "Connect agency sub-accounts (Location ID) so each client workspace syncs leads, tags, and booked appointments cleanly.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "GHL Location ID",
    account_id_placeholder: "loc_9xA8b2...",
    secret_label: "GHL Private Integration Token",
    docs_hint: "Built for agencies running LeadSprint across dozens of GHL sub-accounts.",
  },
  {
    provider_key: "salesforce",
    display_name: "Salesforce Sales Cloud",
    category: "crm",
    direction: "bidirectional",
    vertical_hint: "Auto, Solar & Enterprise Teams",
    description: "Route Salesforce Web-to-Lead records into instant AI calls and push qualification scores back to Opportunity records.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "Salesforce Org / Instance ID",
    account_id_placeholder: "00D8c00000...",
    secret_label: "Salesforce Webhook Secret",
    docs_hint: "Supports outbound HTTPS webhook sync on call completion & booking.",
  },
  {
    provider_key: "servicetitan",
    display_name: "ServiceTitan",
    category: "crm",
    direction: "bidirectional",
    vertical_hint: "HVAC, Plumbing & Electrical",
    description: "Native ServiceTitan job request intake with automatic emergency classification, ZIP verification, and dispatch booking sync.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "ServiceTitan Tenant ID",
    account_id_placeholder: "st_tenant_8821",
    secret_label: "ServiceTitan App Key / Secret",
    docs_hint: "Pairs with After-Hours Emergency Triage and 60-Second Dispatch agents.",
  },
  {
    provider_key: "housecall_pro",
    display_name: "Housecall Pro",
    category: "crm",
    direction: "bidirectional",
    vertical_hint: "Home Services",
    description: "Ingest Housecall Pro web booking leads and send qualified job notes and scheduled visit times back automatically.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "Housecall Pro Company ID",
    account_id_placeholder: "hcp_comp_104",
    secret_label: "Housecall Pro API Key",
    docs_hint: "Native payload normalization enabled out of the box.",
  },
  {
    provider_key: "jobber",
    display_name: "Jobber",
    category: "crm",
    direction: "bidirectional",
    vertical_hint: "Roofing, Landscaping & Trades",
    description: "Trigger instant estimate-booking calls from Jobber work requests and sync confirmed inspection times.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "Jobber Account ID",
    account_id_placeholder: "jobber_acct_...",
    secret_label: "Jobber Webhook Secret",
    docs_hint: "Connect via Zapier/Make or direct HTTPS webhook bridge.",
  },
  {
    provider_key: "dentrix_nexhealth",
    display_name: "NexHealth / Dentrix",
    category: "crm",
    direction: "bidirectional",
    vertical_hint: "Dental & MedSpa",
    description: "Connect patient scheduling inquiries from NexHealth or practice websites to your clinic's AI booking concierge.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "Practice Location ID",
    account_id_placeholder: "loc_clinic_01",
    secret_label: "NexHealth API Key",
    docs_hint: "Keeps scheduling metadata separate from clinical records.",
  },
  {
    provider_key: "clio",
    display_name: "Clio Grow / Manage",
    category: "crm",
    direction: "bidirectional",
    vertical_hint: "Legal Intake",
    description: "Capture inbound legal matters from Clio Grow forms and sync qualified consultation notes back to Clio.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "Clio Firm ID",
    account_id_placeholder: "clio_firm_...",
    secret_label: "Clio Intake Token",
    docs_hint: "Pairs with Case Evaluation & Legal Intake Agent.",
  },

  // Lead Sources & Automation
  {
    provider_key: "meta_lead_ads",
    display_name: "Meta Lead Ads",
    category: "lead_source",
    direction: "inbound",
    vertical_hint: "All Businesses",
    description: "Native Facebook & Instagram Instant Form parser capturing verbatim TCPA consent text and form ID evidence.",
    supports_secret: false,
    supports_webhook_url: false,
    supports_account_id: true,
    account_id_label: "Meta Page / Form ID",
    account_id_placeholder: "meta_form_2026_spring",
    secret_label: "Webhook Secret",
    docs_hint: "Uses your per-workspace Intake Webhook Secret for HMAC verification.",
  },
  {
    provider_key: "google_lsa",
    display_name: "Google Local Services Ads",
    category: "lead_source",
    direction: "inbound",
    vertical_hint: "Home Services & Legal",
    description: "Instant intake for Google LSA message & booking leads with replay deduplication and ZIP service-area checks.",
    supports_secret: false,
    supports_webhook_url: false,
    supports_account_id: true,
    account_id_label: "Google LSA Customer ID",
    account_id_placeholder: "123-456-7890",
    secret_label: "Webhook Secret",
    docs_hint: "Automatically deduplicates polled lead_id records.",
  },
  {
    provider_key: "zapier_make",
    display_name: "Zapier & Make",
    category: "automation",
    direction: "bidirectional",
    vertical_hint: "Any Form, Sheet or CRM",
    description: "Connect 6,000+ apps via signed JSON webhooks for inbound lead intake and outbound call-completed triggers.",
    supports_secret: true,
    supports_webhook_url: true,
    supports_account_id: false,
    account_id_label: "Scenario / Zap Label",
    account_id_placeholder: "LeadSprint Post-Call Sync",
    secret_label: "Outbound Signing Secret",
    docs_hint: "Add an HTTPS Catch Hook URL to push completed call summaries & transcripts.",
  },
  {
    provider_key: "slack_alerts",
    display_name: "Slack / Teams Alerts",
    category: "automation",
    direction: "outbound",
    vertical_hint: "All Businesses",
    description: "Send instant channel alerts for hot leads, booked appointments, human transfers, and after-hours emergencies.",
    supports_secret: false,
    supports_webhook_url: true,
    supports_account_id: true,
    account_id_label: "Target Channel",
    account_id_placeholder: "#dispatch-alerts",
    secret_label: "Signing Secret",
    docs_hint: "Requires a valid HTTPS Incoming Webhook URL.",
  },
];

export function getBlueprintByKey(key: string | null | undefined): BusinessBlueprint | undefined {
  if (!key) return undefined;
  return BUSINESS_BLUEPRINTS.find((b) => b.key === key);
}

export function getCatalogItem(providerKey: string): IntegrationCatalogItem | undefined {
  return INTEGRATION_CATALOG.find((item) => item.provider_key === providerKey);
}
