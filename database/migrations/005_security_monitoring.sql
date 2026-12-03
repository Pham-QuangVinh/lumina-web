-- Additive only. Apply with the migration owner; never from an HTTP request.
ALTER TABLE activity_logs ADD COLUMN request_id uuid;
ALTER TABLE activity_logs ADD COLUMN security_context jsonb;
ALTER TABLE activity_logs ADD CONSTRAINT activity_security_context_bounded
  CHECK (security_context IS NULL OR (jsonb_typeof(security_context)='object' AND octet_length(security_context::text)<=4096));

CREATE TABLE security_events (
  id uuid PRIMARY KEY,
  dedup_key varchar(160) NOT NULL UNIQUE,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL,
  event_type varchar(64) NOT NULL CHECK (event_type IN ('AUTHENTICATION_REQUIRED','AUTHENTICATION_DENIED','ACCOUNT_DISABLED','AUTHORIZATION_DENIED','RESOURCE_ACCESS_DENIED','ACCESS_JWT_MISSING','ACCESS_JWT_INVALID','ACCESS_JWT_EXPIRED','IAP_IDENTITY_MISMATCH','ZERO_TRUST_POLICY_DENIED','IAP_UNAVAILABLE','MONITORING_DATA_READ','MONITORING_EXPORTED','ALERT_RECONCILIATION_REQUESTED','PASSWORD_RESET_DELIVERY_FAILED','CSRF_DENIED','PROXY_REJECTED','REQUEST_SECURITY_REJECTED')),
  category varchar(32) NOT NULL CHECK (category IN ('AUTHENTICATION','AUTHORIZATION','ZERO_TRUST','ADMINISTRATION','OPERATIONAL')),
  severity varchar(8) NOT NULL CHECK (severity IN ('LOW','MEDIUM','HIGH','CRITICAL')),
  actor_user_id integer REFERENCES users(id) ON DELETE RESTRICT,
  target_user_id integer REFERENCES users(id) ON DELETE RESTRICT,
  actor_assurance varchar(16) NOT NULL CHECK (actor_assurance IN ('UNKNOWN','SESSION','IAP_ONLY','IAP_SESSION')),
  actor_role varchar(16) CHECK (actor_role IN ('Admin','Employee','Guest')),
  method varchar(8) NOT NULL CHECK (method IN ('GET','HEAD','POST','PUT','DELETE','OTHER')),
  route_template varchar(160) NOT NULL,
  status_code smallint NOT NULL CHECK (status_code BETWEEN 100 AND 599),
  source varchar(32) NOT NULL CHECK (source IN ('BACKEND_GATE','BACKEND_AUTHORIZATION','BACKEND_AUTHENTICATION','BACKEND_OPERATIONAL')),
  decision varchar(8) NOT NULL CHECK (decision IN ('ALLOW','DENY','ERROR')),
  reason_code varchar(64) NOT NULL,
  client_key char(64) CHECK (client_key ~ '^[a-f0-9]{64}$'),
  client_key_version varchar(16),
  metadata jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(metadata)='object' AND octet_length(metadata::text)<=4096),
  CHECK ((client_key IS NULL) = (client_key_version IS NULL))
);
CREATE TABLE security_alerts (
  id uuid PRIMARY KEY,
  rule_id varchar(64) NOT NULL,
  rule_version varchar(32) NOT NULL,
  subject_key varchar(96) NOT NULL,
  subject_kind varchar(8) NOT NULL CHECK (subject_kind IN ('ACTOR','TARGET','ROLE','CLIENT')),
  subject_user_id integer REFERENCES users(id) ON DELETE RESTRICT,
  subject_role_id integer REFERENCES roles(id) ON DELETE RESTRICT,
  severity varchar(8) NOT NULL CHECK (severity IN ('LOW','MEDIUM','HIGH','CRITICAL')),
  status varchar(16) NOT NULL CHECK (status IN ('OPEN','ACKNOWLEDGED','INVESTIGATING','RESOLVED','FALSE_POSITIVE')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  first_matched_at timestamptz NOT NULL,
  last_matched_at timestamptz NOT NULL,
  trigger_count integer NOT NULL CHECK (trigger_count>0),
  latest_window_count integer NOT NULL CHECK (latest_window_count>0),
  threshold_snapshot integer NOT NULL CHECK (threshold_snapshot>0),
  window_seconds_snapshot integer NOT NULL CHECK (window_seconds_snapshot>0),
  last_event_key varchar(80) NOT NULL,
  evidence_start timestamptz NOT NULL,
  evidence_end timestamptz NOT NULL,
  sample_event_keys jsonb NOT NULL CHECK (jsonb_typeof(sample_event_keys)='array' AND jsonb_array_length(sample_event_keys)<=10 AND octet_length(sample_event_keys::text)<=1024),
  status_version integer NOT NULL DEFAULT 1 CHECK (status_version>0),
  last_reviewed_by integer REFERENCES users(id) ON DELETE RESTRICT,
  closed_at timestamptz,
  resolution_code varchar(64),
  CHECK ((status IN ('RESOLVED','FALSE_POSITIVE')) = (closed_at IS NOT NULL AND resolution_code IS NOT NULL)),
  CHECK (evidence_start<=evidence_end AND first_matched_at<=last_matched_at),
  CHECK ((subject_kind IN ('ACTOR','TARGET') AND subject_user_id IS NOT NULL AND subject_role_id IS NULL)
      OR (subject_kind='ROLE' AND subject_role_id IS NOT NULL AND subject_user_id IS NULL)
      OR (subject_kind='CLIENT' AND subject_user_id IS NULL AND subject_role_id IS NULL))
);
CREATE TABLE security_alert_history (
  id uuid PRIMARY KEY,
  alert_id uuid NOT NULL REFERENCES security_alerts(id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_user_id integer REFERENCES users(id) ON DELETE RESTRICT,
  request_id uuid,
  operation_id uuid NOT NULL,
  command_hash char(64) NOT NULL CHECK (command_hash ~ '^[a-f0-9]{64}$'),
  from_status varchar(16) CHECK (from_status IN ('OPEN','ACKNOWLEDGED','INVESTIGATING','RESOLVED','FALSE_POSITIVE')),
  to_status varchar(16) NOT NULL CHECK (to_status IN ('OPEN','ACKNOWLEDGED','INVESTIGATING','RESOLVED','FALSE_POSITIVE')),
  reason_code varchar(64) NOT NULL,
  resulting_version integer NOT NULL CHECK (resulting_version>0),
  UNIQUE (alert_id,operation_id),
  CHECK (from_status IS NOT NULL OR to_status='OPEN')
);

CREATE INDEX security_events_time ON security_events(occurred_at DESC,id DESC);
CREATE INDEX security_events_actor_type_time ON security_events(actor_user_id,event_type,occurred_at DESC);
CREATE INDEX security_events_client_type_time ON security_events(client_key,event_type,occurred_at DESC) WHERE client_key IS NOT NULL;
CREATE INDEX security_events_request ON security_events(request_id);
CREATE INDEX security_events_recorded ON security_events(recorded_at DESC);
CREATE INDEX activity_security_time ON activity_logs(created_at DESC,id DESC) WHERE security_context IS NOT NULL;
CREATE INDEX activity_security_type_target_time ON activity_logs((security_context->>'eventType'),user_id,created_at DESC) WHERE security_context IS NOT NULL;
CREATE INDEX activity_request ON activity_logs(request_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX security_alerts_one_active ON security_alerts(rule_id,subject_key) WHERE status IN ('OPEN','ACKNOWLEDGED','INVESTIGATING');
CREATE INDEX security_alerts_status_time ON security_alerts(status,created_at DESC,id DESC);
CREATE INDEX security_alerts_subject_time ON security_alerts(rule_id,subject_key,created_at DESC);
CREATE INDEX security_alert_history_order ON security_alert_history(alert_id,occurred_at,id);

-- The view is a projection, not a second copy of existing authentication/admin events.
CREATE VIEW security_event_feed WITH (security_invoker=true) AS
SELECT 's.'||id::text AS event_key, occurred_at, recorded_at, request_id, event_type::text, category::text, severity::text,
  actor_user_id,target_user_id,actor_role::text,actor_assurance::text,method::text,route_template::text,status_code,
  source::text,decision::text,reason_code::text,metadata,client_key::text,client_key_version::text,'CAPTURED'::text AS context_quality
FROM security_events
UNION ALL
SELECT 'a.'||a.id::text,a.created_at,NULL::timestamptz,a.request_id,a.event_type,
  CASE WHEN a.event_type IN ('LOGIN_SUCCESS','LOGIN_FAILED','LOGOUT','PASSWORD_RESET','PASSWORD_CHANGED') THEN 'AUTHENTICATION' ELSE 'ADMINISTRATION' END,
  CASE WHEN a.event_type IN ('USER_DISABLED','USER_LOCKED','USER_DELETED','ROLE_CHANGED','PERMISSION_CHANGED','RECOVERY_EMAIL_CHANGED') THEN 'MEDIUM' ELSE 'LOW' END,
  CASE WHEN a.action IN ('LOGIN_FAILED','REGISTER') THEN NULL
       WHEN a.security_context IS NOT NULL THEN (a.security_context->>'actorUserId')::integer ELSE a.user_id END,
  CASE WHEN a.security_context IS NOT NULL THEN (a.security_context->>'targetUserId')::integer
       WHEN a.action IN ('LOGIN_FAILED','REGISTER') THEN a.user_id ELSE NULL END,
  a.security_context->>'actorRole',COALESCE(a.security_context->>'actorAssurance','UNKNOWN'),a.security_context->>'method',a.security_context->>'routeTemplate',NULL::smallint,
  'ACTIVITY_LOG',CASE WHEN a.event_type='LOGIN_FAILED' THEN 'DENY' ELSE 'ALLOW' END,
  CASE WHEN a.event_type='LOGIN_FAILED' THEN 'CREDENTIALS_INVALID' ELSE 'ACTION_RECORDED' END,
  COALESCE(a.security_context-'schemaVersion'-'eventType'-'actorUserId'-'targetUserId'-'actorRole'-'actorAssurance'-'method'-'routeTemplate'-'clientKey'-'clientKeyVersion','{}'::jsonb),
  a.security_context->>'clientKey',a.security_context->>'clientKeyVersion',CASE WHEN a.security_context IS NULL THEN 'LEGACY' ELSE 'CAPTURED' END
FROM (
 SELECT l.*,COALESCE(l.security_context->>'eventType',CASE l.action
  WHEN 'LOGIN' THEN 'LOGIN_SUCCESS' WHEN 'LOGIN_FAILED' THEN 'LOGIN_FAILED' WHEN 'LOGOUT' THEN 'LOGOUT'
  WHEN 'RESET_PASSWORD' THEN 'PASSWORD_RESET' WHEN 'CHANGE_PASSWORD' THEN 'PASSWORD_CHANGED'
  WHEN 'REGISTER' THEN 'USER_CREATED' WHEN 'CREATE_USERS' THEN 'USER_CREATED' WHEN 'DELETE_USERS' THEN 'USER_DELETED'
  WHEN 'CHANGE_ROLE' THEN 'LEGACY_ROLE_ASSIGNMENT' WHEN 'CHANGE_RECOVERY_EMAIL' THEN 'RECOVERY_EMAIL_CHANGED' END) AS event_type
 FROM activity_logs l WHERE l.action<>'SYSTEM_SEED'
) a
WHERE a.event_type IN ('LOGIN_SUCCESS','LOGIN_FAILED','LOGOUT','PASSWORD_RESET','PASSWORD_CHANGED','USER_CREATED','USER_DISABLED','USER_LOCKED','USER_ENABLED','USER_DELETED','ROLE_CHANGED','LEGACY_ROLE_ASSIGNMENT','PERMISSION_CHANGED','RECOVERY_EMAIL_CHANGED');

REVOKE ALL ON security_events,security_alerts,security_alert_history,security_event_feed FROM PUBLIC;
ALTER TABLE security_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_alert_history ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE r text; t text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON security_events,security_alerts,security_alert_history,security_event_feed FROM %I',r);
    END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='lumina_app') THEN
    GRANT SELECT,INSERT ON security_events,security_alerts,security_alert_history TO lumina_app;
    GRANT SELECT ON security_event_feed TO lumina_app;
    GRANT UPDATE(updated_at,last_matched_at,latest_window_count,last_event_key,evidence_start,evidence_end,sample_event_keys,status,status_version,last_reviewed_by,closed_at,resolution_code) ON security_alerts TO lumina_app;
    FOREACH t IN ARRAY ARRAY['security_events','security_alerts','security_alert_history'] LOOP
      EXECUTE format('CREATE POLICY security_read ON %I FOR SELECT TO lumina_app USING(true)',t);
      EXECUTE format('CREATE POLICY security_insert ON %I FOR INSERT TO lumina_app WITH CHECK(true)',t);
    END LOOP;
    CREATE POLICY security_update ON security_alerts FOR UPDATE TO lumina_app USING(true) WITH CHECK(true);
  END IF;
END $$;
