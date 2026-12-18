CREATE TABLE IF NOT EXISTS "business_memberships" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"business_id" text NOT NULL,
	"role" text DEFAULT 'owner' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "business_memberships" ADD CONSTRAINT "business_memberships_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "business_memberships_user_business_unique" ON "business_memberships" USING btree ("user_id","business_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "business_agents" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"name" text NOT NULL,
	"role_type" text DEFAULT 'speed_to_lead' NOT NULL,
	"provider" text DEFAULT 'retell' NOT NULL,
	"external_agent_id" text,
	"voice_id" text,
	"outbound_from_number" text,
	"language" text DEFAULT 'en-US' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"routing_sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"greeting_script" text DEFAULT '' NOT NULL,
	"system_prompt" text DEFAULT '' NOT NULL,
	"qualification_questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"escalation_trigger" text DEFAULT 'Transfer to a human specialist when pricing, legal, or urgent safety topics come up.' NOT NULL,
	"cal_event_type_id" text,
	"max_attempts" integer DEFAULT 2 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "business_agents" ADD CONSTRAINT "business_agents_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "business_integrations" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"provider_key" text NOT NULL,
	"category" text NOT NULL,
	"display_name" text NOT NULL,
	"direction" text DEFAULT 'inbound' NOT NULL,
	"status" text DEFAULT 'disconnected' NOT NULL,
	"webhook_url" text,
	"external_account_id" text,
	"config_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secret_encrypted" text,
	"secret_hint" text,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "business_integrations" ADD CONSTRAINT "business_integrations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "business_integrations_business_provider_unique" ON "business_integrations" USING btree ("business_id","provider_key");
