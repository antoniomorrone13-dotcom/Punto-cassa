import { relations } from 'drizzle-orm';
import {
  integer,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
});

export const sessioniCassa = pgTable('sessioni_cassa', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid').notNull(),
  aperturaOra: timestamp('apertura_ora', { withTimezone: true }).defaultNow().notNull(),
  chiusuraOra: timestamp('chiusura_ora', { withTimezone: true }),
  stato: text('stato').notNull().default('aperta'), // 'aperta' | 'chiusa'
  fondoIniziale: numeric('fondo_iniziale', { precision: 12, scale: 2 }).notNull(),
  totaleContantiAtteso: numeric('totale_contanti_atteso', {
    precision: 12,
    scale: 2,
  })
    .notNull()
    .default('0.00'),
  totaleContantiContati: numeric('totale_contanti_contati', {
    precision: 12,
    scale: 2,
  }),
  totaleCarta: numeric('totale_carta', { precision: 12, scale: 2 })
    .notNull()
    .default('0.00'),
  differenza: numeric('differenza', { precision: 12, scale: 2 }),
  noteChiusura: text('note_chiusura'),
});

export const movimentiCassa = pgTable('movimenti_cassa', {
  id: serial('id').primaryKey(),
  sessioneId: integer('sessione_id')
    .references(() => sessioniCassa.id)
    .notNull(),
  userUid: text('user_uid').notNull(),
  tipo: text('tipo').notNull(), // 'vendita' | 'entrata' | 'uscita'
  metodoPagamento: text('metodo_pagamento').notNull(), // 'Contanti' | 'Carta / POS' | 'Carta di Credito'
  importo: numeric('importo', { precision: 12, scale: 2 }).notNull(),
  descrizione: text('descrizione').notNull(),
  riferimentoScontrino: text('riferimento_scontrino'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessioniCassaRelations = relations(sessioniCassa, ({ many }) => ({
  movimenti: many(movimentiCassa),
}));

export const movimentiCassaRelations = relations(movimentiCassa, ({ one }) => ({
  sessione: one(sessioniCassa, {
    fields: [movimentiCassa.sessioneId],
    references: [sessioniCassa.id],
  }),
}));
