-- Order lifecycle state machine and pg_cron scheduler.
-- Valid transitions:
--   PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
--   PLACED | ACCEPTED -> CANCELLED (user action)
-- Invalid transitions are rejected by trigger.

CREATE OR REPLACE FUNCTION public.enforce_order_status_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  IF (OLD.status = 'PLACED' AND NEW.status IN ('ACCEPTED', 'CANCELLED'))
     OR (OLD.status = 'ACCEPTED' AND NEW.status IN ('PREPARING', 'CANCELLED'))
     OR (OLD.status = 'PREPARING' AND NEW.status = 'OUT_FOR_DELIVERY')
     OR (OLD.status = 'OUT_FOR_DELIVERY' AND NEW.status = 'DELIVERED')
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Invalid order status transition: % -> %', OLD.status, NEW.status
    USING ERRCODE = 'check_violation';
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_status_transition ON public.orders;
CREATE TRIGGER trg_orders_status_transition
  BEFORE UPDATE OF status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_order_status_transition();

CREATE OR REPLACE FUNCTION public.advance_orders(p_stage_seconds integer DEFAULT 20)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_moved integer := 0;
  v_row record;
  v_next text;
BEGIN
  FOR v_row IN
    SELECT id, status
    FROM public.orders
    WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')
      AND status_updated_at <= v_now - make_interval(secs => GREATEST(p_stage_seconds, 1))
    FOR UPDATE SKIP LOCKED
  LOOP
    v_next := CASE v_row.status
      WHEN 'PLACED' THEN 'ACCEPTED'
      WHEN 'ACCEPTED' THEN 'PREPARING'
      WHEN 'PREPARING' THEN 'OUT_FOR_DELIVERY'
      WHEN 'OUT_FOR_DELIVERY' THEN 'DELIVERED'
      ELSE NULL
    END;

    IF v_next IS NOT NULL THEN
      UPDATE public.orders
      SET status = v_next,
          status_updated_at = v_now
      WHERE id = v_row.id;

      INSERT INTO public.order_events (order_id, from_status, to_status, actor, created_at)
      VALUES (v_row.id, v_row.status, v_next, 'system', v_now);

      v_moved := v_moved + 1;
    END IF;
  END LOOP;

  RETURN v_moved;
END;
$$;

-- Enable pg_cron (if permitted on the project) and schedule every 10 seconds.
-- On Supabase Free tier, pg_cron >= 1.5 supports sub-minute "10 seconds" interval syntax.
CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $$
DECLARE
  v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id FROM cron.job WHERE jobname = 'twiggy_advance_orders';
  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;

  PERFORM cron.schedule(
    'twiggy_advance_orders',
    '10 seconds',
    $cmd$SELECT public.advance_orders(20);$cmd$
  );
END $$;
