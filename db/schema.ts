import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const historyClients = sqliteTable('history_clients', {
  id: text('id').primaryKey(),
  legacyKey: text('legacy_key').notNull(),
  name: text('name').notNull(),
  state: text('state').notNull(),
  routeToken: text('route_token').notNull(),
  createdAt: text('created_at').notNull(),
}, table => [uniqueIndex('idx_history_clients_legacy_key').on(table.legacyKey), uniqueIndex('idx_history_clients_route_token').on(table.routeToken)]);

export const historyEmails = sqliteTable('history_emails', {
  id: text('id').primaryKey(),
  clientId: text('client_id').notNull().references(() => historyClients.id),
  dedupeKey: text('dedupe_key').notNull(),
  subject: text('subject').notNull(),
  sender: text('sender').notNull(),
  recipients: text('recipients').notNull(),
  cc: text('cc').notNull(),
  sentAt: text('sent_at'),
  textBody: text('text_body').notNull(),
  htmlBody: text('html_body').notNull(),
  project: text('project').notNull(),
  source: text('source').notNull(),
  originalKey: text('original_key').notNull(),
  originalName: text('original_name').notNull(),
  authorId: text('author_id').notNull(),
  recordedAt: text('recorded_at').notNull(),
}, table => [uniqueIndex('idx_history_emails_dedupe').on(table.clientId, table.dedupeKey), index('idx_history_emails_client_date').on(table.clientId, table.sentAt)]);

export const historyAttachments = sqliteTable('history_attachments', {
  id: text('id').primaryKey(),
  emailId: text('email_id').notNull().references(() => historyEmails.id, {onDelete: 'cascade'}),
  objectKey: text('object_key').notNull(),
  name: text('name').notNull(),
  contentType: text('content_type').notNull(),
  size: integer('size').notNull(),
  contentId: text('content_id'),
  inline: integer('inline').notNull(),
}, table => [index('idx_history_attachments_email').on(table.emailId)]);

export const clientOrders = sqliteTable('client_orders', {
  id: text('id').primaryKey(),
  clientId: text('client_id').notNull().references(() => historyClients.id),
  projectKey: text('project_key').notNull(),
  payload: text('payload').notNull(),
  status: text('status').notNull(),
  revision: integer('revision').notNull(),
  authorId: text('author_id').notNull(),
  updatedBy: text('updated_by').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [uniqueIndex('idx_client_orders_project').on(table.clientId, table.projectKey), index('idx_client_orders_date').on(table.clientId, table.createdAt)]);
