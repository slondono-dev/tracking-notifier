
CREATE TABLE shipment (
  id_shipment     BIGSERIAL   NOT NULL,
  tenant_id       TEXT        NOT NULL,
  tracking_number TEXT        NOT NULL,
  current_status  TEXT        NOT NULL,
  last_event_at   TIMESTAMPTZ NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pk_shipment PRIMARY KEY (id_shipment),

  -- Double primary on UNIQUE sentence
  CONSTRAINT uq_shipment_tenant_tracking UNIQUE (tenant_id, tracking_number)
);

CREATE TABLE tracking_event (
  id_tracking_event BIGSERIAL   NOT NULL,
  fk_shipment       BIGINT      NOT NULL,
  tenant_id         TEXT        NOT NULL,
  event_id          UUID        NOT NULL,
  status            TEXT        NOT NULL,
  occurred_at       TIMESTAMPTZ NOT NULL,
  note              TEXT,
  received_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pk_tracking_event PRIMARY KEY (id_tracking_event),
  CONSTRAINT fk_tracking_event_shipment FOREIGN KEY (fk_shipment) REFERENCES shipment (id_shipment),
  CONSTRAINT uq_tracking_event_tenant_event UNIQUE (tenant_id, event_id)
);

-- The history of one shipment
CREATE INDEX ix_tracking_event_shipment ON tracking_event (fk_shipment, occurred_at);

CREATE TABLE webhook (
  id_webhook BIGSERIAL   NOT NULL,
  tenant_id  TEXT        NOT NULL,
  url        TEXT        NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pk_webhook PRIMARY KEY (id_webhook),
  CONSTRAINT uq_webhook_tenant UNIQUE (tenant_id)
);

CREATE TABLE notification (
  id_notification   BIGSERIAL   NOT NULL,
  fk_tracking_event BIGINT      NOT NULL,
  tenant_id         TEXT        NOT NULL,
  status            TEXT        NOT NULL,
  attempts          INT         NOT NULL DEFAULT 0,
  next_attempt_at   TIMESTAMPTZ NOT NULL,
  last_error        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pk_notification PRIMARY KEY (id_notification),
  CONSTRAINT fk_notification_tracking_event FOREIGN KEY (fk_tracking_event)
    REFERENCES tracking_event (id_tracking_event),
  CONSTRAINT uq_notification_event UNIQUE (fk_tracking_event)
);

-- The worker looks for PENDING rows whose time has come
CREATE INDEX ix_notification_due ON notification (status, next_attempt_at);