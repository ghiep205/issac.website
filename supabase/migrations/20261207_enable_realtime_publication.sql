-- Enable Supabase Realtime postgres_changes events for Club sync settings and core operational tables.
-- Idempotent block: safely skips tables that do not exist yet or are already published.
DO $$
DECLARE
  target_table TEXT;
  candidate_tables TEXT[] := ARRAY[
    'settings',
    'members',
    'score_ledger',
    'events',
    'attendance',
    'fund_campaigns',
    'payment_intents',
    'financial_ledger'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH target_table IN ARRAY candidate_tables
    LOOP
      IF EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = target_table
      ) THEN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_publication_tables
          WHERE pubname = 'supabase_realtime'
            AND schemaname = 'public'
            AND tablename = target_table
        ) THEN
          EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', target_table);
        END IF;
      END IF;
    END LOOP;
  END IF;
END
$$;
