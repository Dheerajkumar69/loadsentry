import { sql, relations } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// Users table
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: varchar('role', { length: 50 }).notNull().default('admin'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  disabledAt: timestamp('disabled_at', { withTimezone: true }),
});

// Targets table
export const targets = pgTable(
  'targets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    name: varchar('name', { length: 255 }).notNull(),
    baseUrl: text('base_url').notNull(),
    hostname: varchar('hostname', { length: 255 }).notNull(),
    port: integer('port').notNull(),
    scheme: varchar('scheme', { length: 10 }).notNull(),
    environment: varchar('environment', { length: 50 }).notNull(),
    verificationStatus: varchar('verification_status', { length: 50 })
      .notNull()
      .default('unverified'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verificationExpiresAt: timestamp('verification_expires_at', { withTimezone: true }),
    authorizedPaths: jsonb('authorized_paths').notNull().default(['/']),
    encryptedCredentials: text('encrypted_credentials'),
    credentialsType: varchar('credentials_type', { length: 50 }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('targets_hostname_port_scheme_unique')
      .on(table.hostname, table.port, table.scheme)
      .where(sql`deleted_at IS NULL`),
  ]
);

// Target verifications table
export const targetVerifications = pgTable('target_verifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  targetId: uuid('target_id')
    .notNull()
    .references(() => targets.id),
  challengeType: varchar('challenge_type', { length: 50 })
    .notNull()
    .default('dns_txt'),
  tokenHash: text('token_hash').notNull(),
  recordName: varchar('record_name', { length: 255 }).notNull(),
  // Deprecated: plaintext tokens are no longer stored. Kept nullable for existing rows.
  recordValue: varchar('record_value', { length: 255 }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Test profiles table
export const testProfiles = pgTable('test_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull().unique(),
  profileType: varchar('profile_type', { length: 50 }).notNull(),
  description: text('description'),
  configuration: jsonb('configuration').notNull(),
  version: integer('version').notNull().default(1),
  isBuiltin: boolean('is_builtin').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Test runs table
export const testRuns = pgTable(
  'test_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    targetId: uuid('target_id')
      .notNull()
      .references(() => targets.id),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => testProfiles.id),
    profileVersion: integer('profile_version').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    state: varchar('state', { length: 50 }).notNull().default('draft'),
    outcome: varchar('outcome', { length: 50 }),
    requestedConfig: jsonb('requested_config').notNull(),
    effectiveConfig: jsonb('effective_config').notNull(),
    idempotencyKey: varchar('idempotency_key', { length: 255 }).unique(),
    workerId: varchar('worker_id', { length: 255 }),
    queuedAt: timestamp('queued_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    stopReason: text('stop_reason'),
    failureReason: text('failure_reason'),
    summary: jsonb('summary'),
    reportVersion: integer('report_version'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    configSnapshot: jsonb('config_snapshot'),
    effectiveLimits: jsonb('effective_limits'),
    manifestSignature: text('manifest_signature'),
    encryptedCredentials: text('encrypted_credentials'),
    scheduleId: uuid('schedule_id'),
    initiatedBy: uuid('initiated_by').references(() => users.id),
    environment: varchar('environment', { length: 50 }).default('production'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('test_runs_state_idx').on(table.state),
    index('test_runs_target_id_idx').on(table.targetId),
  ]
);

// Run metrics table
export const runMetrics = pgTable(
  'run_metrics',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => testRuns.id),
    bucketStart: timestamp('bucket_start', { withTimezone: true }).notNull(),
    bucketEnd: timestamp('bucket_end', { withTimezone: true }).notNull(),
    metrics: jsonb('metrics').notNull(),
    source: varchar('source', { length: 50 }).notNull().default('k6'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('run_metrics_run_id_bucket_start_idx').on(table.runId, table.bucketStart),
  ]
);

// Run findings table
export const runFindings = pgTable(
  'run_findings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => testRuns.id),
    severity: varchar('severity', { length: 20 }).notNull(),
    category: varchar('category', { length: 100 }).notNull(),
    title: varchar('title', { length: 500 }).notNull(),
    description: text('description'),
    evidence: jsonb('evidence'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('run_findings_run_id_idx').on(table.runId),
  ]
);

// Audit events table
export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').references(() => users.id),
    action: varchar('action', { length: 255 }).notNull(),
    targetType: varchar('target_type', { length: 100 }),
    targetRefId: uuid('target_ref_id'),
    runId: uuid('run_id').references(() => testRuns.id),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('audit_events_action_created_at_idx').on(table.action, table.createdAt),
  ]
);

// System settings table
export const systemSettings = pgTable('system_settings', {
  key: varchar('key', { length: 255 }).primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedBy: uuid('updated_by').references(() => users.id),
});

// Workers table
export const workers = pgTable('workers', {
  id: varchar('id', { length: 255 }).primaryKey(),
  name: varchar('name', { length: 255 }).notNull(),
  status: varchar('status', { length: 50 }).notNull().default('idle'),
  version: varchar('version', { length: 50 }),
  capabilities: jsonb('capabilities'),
  maxConcurrentRuns: integer('max_concurrent_runs').notNull().default(1),
  maxVirtualUsers: integer('max_virtual_users').notNull().default(5),
  currentRunId: uuid('current_run_id').references(() => testRuns.id),
  lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
  registeredAt: timestamp('registered_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  targets: many(targets),
  testRuns: many(testRuns),
  auditEvents: many(auditEvents),
  systemSettings: many(systemSettings),
}));

export const targetsRelations = relations(targets, ({ one, many }) => ({
  user: one(users, {
    fields: [targets.userId],
    references: [users.id],
  }),
  verifications: many(targetVerifications),
  testRuns: many(testRuns),
}));

export const targetVerificationsRelations = relations(targetVerifications, ({ one }) => ({
  target: one(targets, {
    fields: [targetVerifications.targetId],
    references: [targets.id],
  }),
}));

export const testProfilesRelations = relations(testProfiles, ({ many }) => ({
  testRuns: many(testRuns),
}));

export const testRunsRelations = relations(testRuns, ({ one, many }) => ({
  target: one(targets, {
    fields: [testRuns.targetId],
    references: [targets.id],
  }),
  profile: one(testProfiles, {
    fields: [testRuns.profileId],
    references: [testProfiles.id],
  }),
  creator: one(users, {
    fields: [testRuns.createdBy],
    references: [users.id],
  }),
  metrics: many(runMetrics),
  findings: many(runFindings),
  auditEvents: many(auditEvents),
}));

export const runMetricsRelations = relations(runMetrics, ({ one }) => ({
  run: one(testRuns, {
    fields: [runMetrics.runId],
    references: [testRuns.id],
  }),
}));

export const runFindingsRelations = relations(runFindings, ({ one }) => ({
  run: one(testRuns, {
    fields: [runFindings.runId],
    references: [testRuns.id],
  }),
}));

export const auditEventsRelations = relations(auditEvents, ({ one }) => ({
  actor: one(users, {
    fields: [auditEvents.actorId],
    references: [users.id],
  }),
  run: one(testRuns, {
    fields: [auditEvents.runId],
    references: [testRuns.id],
  }),
}));

export const systemSettingsRelations = relations(systemSettings, ({ one }) => ({
  updatedByUser: one(users, {
    fields: [systemSettings.updatedBy],
    references: [users.id],
  }),
}));

// Inferred Types
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type Target = typeof targets.$inferSelect;
export type NewTarget = typeof targets.$inferInsert;

export type TargetVerification = typeof targetVerifications.$inferSelect;
export type NewTargetVerification = typeof targetVerifications.$inferInsert;

export type TestProfile = typeof testProfiles.$inferSelect;
export type NewTestProfile = typeof testProfiles.$inferInsert;

export type TestRun = typeof testRuns.$inferSelect;
export type NewTestRun = typeof testRuns.$inferInsert;

export type RunMetric = typeof runMetrics.$inferSelect;
export type NewRunMetric = typeof runMetrics.$inferInsert;

export type RunFinding = typeof runFindings.$inferSelect;
export type NewRunFinding = typeof runFindings.$inferInsert;

export type AuditEvent = typeof auditEvents.$inferSelect;
export type NewAuditEvent = typeof auditEvents.$inferInsert;

export type SystemSetting = typeof systemSettings.$inferSelect;
export type NewSystemSetting = typeof systemSettings.$inferInsert;

export type Worker = typeof workers.$inferSelect;
export type NewWorker = typeof workers.$inferInsert;

// Test schedules table (Phase 4.4)
export const testSchedules = pgTable(
  'test_schedules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 255 }).notNull(),
    targetId: uuid('target_id')
      .notNull()
      .references(() => targets.id),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => testProfiles.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    cronExpression: varchar('cron_expression', { length: 100 }).notNull(),
    config: jsonb('config').notNull().default({}),
    enabled: boolean('enabled').notNull().default(true),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    lastRunId: uuid('last_run_id').references(() => testRuns.id),
    previousRunId: uuid('previous_run_id').references(() => testRuns.id),
    lastTriggeredAt: timestamp('last_triggered_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('test_schedules_enabled_next_run_idx').on(table.enabled, table.nextRunAt),
  ]
);

// Webhooks table (Phase 4.5)
export const webhooks = pgTable('webhooks', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
  provider: varchar('provider', { length: 50 }).notNull().default('json'),
  url: text('url').notNull(),
  encryptedSecret: text('encrypted_secret'),
  events: jsonb('events').notNull().default(['run.completed', 'run.failed', 'run.aborted']),
  enabled: boolean('enabled').notNull().default(true),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  lastDeliveredAt: timestamp('last_delivered_at', { withTimezone: true }),
  lastStatusCode: integer('last_status_code'),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// API Keys table (Phase 4.5)
export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 255 }).notNull(),
    keyPrefix: varchar('key_prefix', { length: 20 }).notNull(),
    keyHash: text('key_hash').notNull().unique(),
    scopes: jsonb('scopes').notNull().default(['runs:read', 'runs:write']),
    role: varchar('role', { length: 50 }).notNull().default('operator'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('api_keys_key_hash_idx').on(table.keyHash)]
);

export type TestSchedule = typeof testSchedules.$inferSelect;
export type NewTestSchedule = typeof testSchedules.$inferInsert;

export type Webhook = typeof webhooks.$inferSelect;
export type NewWebhook = typeof webhooks.$inferInsert;

export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;
