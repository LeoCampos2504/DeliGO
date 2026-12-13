-- T7-F19-C3-A0 (M80): adjuntos privados de chat, límites y operaciones por actor, retención de evidencias y
-- protecciones de base. Aditiva: el código anterior no lee las tablas nuevas, las columnas nuevas de
-- chat_attachment_deletion_jobs son nulas y los triggers sobre chat_mensajes sólo rechazan escrituras sobre
-- elementos cubiertos por una retención (que no existen hasta A1) o un cambio de pedidoId (ningún camino lo hace).
-- Las columnas TIMESTAMP(3) guardan UTC, como Prisma; las comparaciones usan la hora UTC explícita.
-- Diseño: codex-reports/T7_F19_C3_DISENO_TECNICO.md §3.9–§3.13 y §6.1, con las condiciones de la revisión de A0.
BEGIN;

CREATE FUNCTION "fn_c3_ahora_utc"() RETURNS TIMESTAMP(3) LANGUAGE sql VOLATILE AS $$
    SELECT (clock_timestamp() AT TIME ZONE 'UTC')::TIMESTAMP(3)
$$;

CREATE FUNCTION "fn_c3_inicio_tx_utc"() RETURNS TIMESTAMP(3) LANGUAGE sql STABLE AS $$
    SELECT (now() AT TIME ZONE 'UTC')::TIMESTAMP(3)
$$;

-- ============================================================================================================
-- adjuntos_chat
-- ============================================================================================================
CREATE TABLE "adjuntos_chat" (
    "id" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "mensajeId" TEXT,
    "origen" TEXT NOT NULL,
    "mensajeOrigenId" TEXT,
    "autorTipo" TEXT NOT NULL,
    "autorRef" TEXT NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "huella" CHAR(64),
    "tipo" TEXT,
    "mimeType" TEXT,
    "bytes" INTEGER,
    "bytesReservados" INTEGER NOT NULL DEFAULT 0,
    "sha256" CHAR(64),
    "ancho" INTEGER,
    "alto" INTEGER,
    "paginas" INTEGER,
    "nombrePresentacion" TEXT,
    "storageKey" TEXT,
    "estado" TEXT NOT NULL,
    "motivoRechazo" TEXT,
    "subidaLeaseToken" UUID,
    "subidaLeaseHasta" TIMESTAMP(3),
    "subidaLeaseVersion" INTEGER NOT NULL DEFAULT 0,
    "leaseTokenPresentado" UUID,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "subidoEn" TIMESTAMP(3),
    "vinculadoEn" TIMESTAMP(3),
    "descartadoEn" TIMESTAMP(3),
    "eliminadoEn" TIMESTAMP(3),
    "borradoVerificadoEn" TIMESTAMP(3),
    CONSTRAINT "adjuntos_chat_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "adjuntos_chat_estado_check" CHECK (
        "estado" IN ('admitido', 'rechazado', 'pendiente', 'vinculado', 'descartado', 'eliminando', 'eliminado')),
    CONSTRAINT "adjuntos_chat_origen_check" CHECK ("origen" IN ('subida', 'heredado')),
    CONSTRAINT "adjuntos_chat_autorTipo_check" CHECK (
        "autorTipo" IN ('cliente', 'invitado', 'negocio', 'pyr_terminal', 'pyr_personal', 'heredado')),
    -- Un heredado nace en pendiente (sin T0), su autor es el mensaje de origen y sólo se vincula a ese mensaje.
    CONSTRAINT "adjuntos_chat_heredado_check" CHECK (
        ("origen" = 'heredado') = ("autorTipo" = 'heredado')
        AND ("origen" = 'heredado') = ("mensajeOrigenId" IS NOT NULL)
        AND ("origen" <> 'heredado' OR ("autorRef" = "mensajeOrigenId" AND "estado" NOT IN ('admitido', 'rechazado')))
        AND ("origen" <> 'heredado' OR "mensajeId" IS NULL OR "mensajeId" = "mensajeOrigenId")),
    CONSTRAINT "adjuntos_chat_tipo_check" CHECK ("tipo" IS NULL OR "tipo" IN ('imagen', 'pdf')),
    CONSTRAINT "adjuntos_chat_mime_check" CHECK (
        "mimeType" IS NULL OR (
            "mimeType" IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
            AND ("mimeType" <> 'image/png' OR "origen" = 'heredado')
            AND ("tipo" IS NULL OR ("tipo" = 'pdf') = ("mimeType" = 'application/pdf')))),
    CONSTRAINT "adjuntos_chat_medidas_check" CHECK (
        ("bytes" IS NULL OR "bytes" > 0)
        AND "bytesReservados" >= 0
        AND ("bytes" IS NULL OR "bytesReservados" >= "bytes")
        AND ("ancho" IS NULL OR "ancho" > 0)
        AND ("alto" IS NULL OR "alto" > 0)
        AND ("paginas" IS NULL OR "paginas" > 0)
        AND ("nombrePresentacion" IS NULL OR (char_length("nombrePresentacion") >= 1 AND char_length("nombrePresentacion") <= 120))),
    CONSTRAINT "adjuntos_chat_hash_check" CHECK (
        ("huella" IS NULL OR "huella" ~ '^[0-9a-f]{64}$') AND ("sha256" IS NULL OR "sha256" ~ '^[0-9a-f]{64}$')),
    CONSTRAINT "adjuntos_chat_storageKey_check" CHECK (
        "storageKey" IS NULL OR "storageKey" ~ '^chat-adjuntos/[A-Za-z0-9_-]{1,64}$'),
    -- Lease de subida: sólo en admitido o pendiente, con token y vencimiento juntos. leaseTokenPresentado es una
    -- columna de paso: el trigger la lee para el fencing y la vacía, así que en reposo siempre es nula.
    CONSTRAINT "adjuntos_chat_lease_check" CHECK (
        ("subidaLeaseToken" IS NULL) = ("subidaLeaseHasta" IS NULL)
        AND ("subidaLeaseToken" IS NULL OR "estado" IN ('admitido', 'pendiente'))
        AND "subidaLeaseVersion" >= 0
        AND "leaseTokenPresentado" IS NULL),
    CONSTRAINT "adjuntos_chat_admitido_check" CHECK (
        "estado" <> 'admitido' OR (
            "huella" IS NULL AND "sha256" IS NULL AND "storageKey" IS NULL AND "subidoEn" IS NULL
            AND "tipo" IS NULL AND "mimeType" IS NULL AND "bytes" IS NULL)),
    CONSTRAINT "adjuntos_chat_rechazado_check" CHECK (
        ("estado" = 'rechazado') = ("motivoRechazo" IS NOT NULL)
        AND ("motivoRechazo" IS NULL OR "motivoRechazo" IN (
            'cuerpo_excedido', 'multipart_invalido', 'formato_no_permitido', 'procesamiento_fallido', 'abandono',
            'acceso_revocado'))
        AND ("estado" <> 'rechazado' OR ("storageKey" IS NULL AND "sha256" IS NULL AND "subidoEn" IS NULL))),
    CONSTRAINT "adjuntos_chat_pendiente_check" CHECK (
        "estado" <> 'pendiente' OR (
            "storageKey" IS NOT NULL AND "tipo" IS NOT NULL
            AND ("origen" = 'heredado' OR (
                "huella" IS NOT NULL AND "sha256" IS NOT NULL AND "mimeType" IS NOT NULL AND "bytes" IS NOT NULL)))),
    CONSTRAINT "adjuntos_chat_subido_check" CHECK (
        "subidoEn" IS NULL OR (
            "sha256" IS NOT NULL AND "bytes" IS NOT NULL AND "mimeType" IS NOT NULL AND "storageKey" IS NOT NULL
            AND "tipo" IS NOT NULL)),
    CONSTRAINT "adjuntos_chat_huella_check" CHECK (
        "origen" <> 'subida' OR "estado" IN ('admitido', 'rechazado') OR "huella" IS NOT NULL),
    CONSTRAINT "adjuntos_chat_sin_mensaje_check" CHECK (
        "estado" NOT IN ('admitido', 'rechazado', 'pendiente', 'descartado') OR ("mensajeId" IS NULL AND "vinculadoEn" IS NULL)),
    CONSTRAINT "adjuntos_chat_vinculado_check" CHECK (
        "estado" NOT IN ('vinculado', 'eliminando') OR (
            "mensajeId" IS NOT NULL AND "subidoEn" IS NOT NULL AND "vinculadoEn" IS NOT NULL)),
    -- Un descartado nunca tuvo mensaje, pero su objeto pudo existir: conserva storageKey para el borrado.
    CONSTRAINT "adjuntos_chat_descartado_check" CHECK (
        ("descartadoEn" IS NULL OR "estado" IN ('descartado', 'eliminado'))
        AND ("estado" <> 'descartado' OR ("descartadoEn" IS NOT NULL AND "storageKey" IS NOT NULL))),
    -- Eliminado llega desde eliminando (vinculado antes) o desde descartado (nunca vinculado): ambos caminos son
    -- válidos sin mensaje, subidoEn ni vinculadoEn en el segundo caso.
    CONSTRAINT "adjuntos_chat_eliminado_check" CHECK (
        ("estado" = 'eliminado') = ("eliminadoEn" IS NOT NULL)
        AND ("borradoVerificadoEn" IS NULL OR "estado" = 'eliminado')
        AND ("estado" <> 'eliminado' OR (
            "storageKey" IS NOT NULL AND (
                ("vinculadoEn" IS NOT NULL AND "mensajeId" IS NOT NULL AND "subidoEn" IS NOT NULL)
                OR ("vinculadoEn" IS NULL AND "mensajeId" IS NULL AND "descartadoEn" IS NOT NULL))))),
    CONSTRAINT "adjuntos_chat_vinculadoEn_check" CHECK (
        "vinculadoEn" IS NULL OR "estado" IN ('vinculado', 'eliminando', 'eliminado'))
);

CREATE UNIQUE INDEX "adjuntos_chat_mensajeId_key" ON "adjuntos_chat"("mensajeId");
CREATE UNIQUE INDEX "adjuntos_chat_mensajeOrigenId_key" ON "adjuntos_chat"("mensajeOrigenId");
CREATE UNIQUE INDEX "adjuntos_chat_storageKey_key" ON "adjuntos_chat"("storageKey");
CREATE UNIQUE INDEX "adjuntos_chat_id_pedidoId_key" ON "adjuntos_chat"("id", "pedidoId");
CREATE UNIQUE INDEX "adjuntos_chat_pedidoId_autorTipo_autorRef_idempotencyKey_key"
    ON "adjuntos_chat"("pedidoId", "autorTipo", "autorRef", "idempotencyKey");
CREATE INDEX "adjuntos_chat_estado_creadoEn_idx" ON "adjuntos_chat"("estado", "creadoEn");
CREATE INDEX "adjuntos_chat_autorTipo_autorRef_creadoEn_idx" ON "adjuntos_chat"("autorTipo", "autorRef", "creadoEn");
CREATE INDEX "adjuntos_chat_pedidoId_autorTipo_autorRef_creadoEn_idx"
    ON "adjuntos_chat"("pedidoId", "autorTipo", "autorRef", "creadoEn");
CREATE INDEX "adjuntos_chat_estado_vinculadoEn_idx" ON "adjuntos_chat"("estado", "vinculadoEn");

ALTER TABLE "adjuntos_chat" ADD CONSTRAINT "adjuntos_chat_pedidoId_fkey"
    FOREIGN KEY ("pedidoId") REFERENCES "pedidos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "adjuntos_chat" ADD CONSTRAINT "adjuntos_chat_mensajeId_fkey"
    FOREIGN KEY ("mensajeId") REFERENCES "chat_mensajes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "adjuntos_chat" ADD CONSTRAINT "adjuntos_chat_mensajeOrigenId_fkey"
    FOREIGN KEY ("mensajeOrigenId") REFERENCES "chat_mensajes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================================================
-- limites_actor (fila de serialización por actor) y operaciones_adjunto_chat (operaciones reales para las cuotas)
-- ============================================================================================================
CREATE TABLE "limites_actor" (
    "actorTipo" TEXT NOT NULL,
    "actorRef" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "limites_actor_pkey" PRIMARY KEY ("actorTipo", "actorRef"),
    CONSTRAINT "limites_actor_actorTipo_check" CHECK (
        "actorTipo" IN ('cliente', 'invitado', 'negocio', 'pyr_terminal', 'pyr_personal'))
);

-- Una fila por operación que consumió recursos (admisión nueva o replay que volvió a leer el cuerpo). Las cuotas de
-- intentos cuentan estas filas, no las filas únicas por clave de adjuntos_chat.
CREATE TABLE "operaciones_adjunto_chat" (
    "id" TEXT NOT NULL,
    "actorTipo" TEXT NOT NULL,
    "actorRef" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "adjuntoId" TEXT,
    "clase" TEXT NOT NULL,
    "bytesLeidos" INTEGER,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "operaciones_adjunto_chat_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "operaciones_adjunto_chat_actorTipo_check" CHECK (
        "actorTipo" IN ('cliente', 'invitado', 'negocio', 'pyr_terminal', 'pyr_personal')),
    CONSTRAINT "operaciones_adjunto_chat_clase_check" CHECK ("clase" IN ('admision', 'replay')),
    CONSTRAINT "operaciones_adjunto_chat_bytesLeidos_check" CHECK ("bytesLeidos" IS NULL OR "bytesLeidos" >= 0)
);
CREATE INDEX "operaciones_adjunto_chat_actorTipo_actorRef_creadoEn_idx"
    ON "operaciones_adjunto_chat"("actorTipo", "actorRef", "creadoEn");
CREATE INDEX "operaciones_adjunto_chat_pedidoId_actorTipo_actorRef_creado_idx"
    ON "operaciones_adjunto_chat"("pedidoId", "actorTipo", "actorRef", "creadoEn");
CREATE INDEX "operaciones_adjunto_chat_creadoEn_idx" ON "operaciones_adjunto_chat"("creadoEn");
CREATE INDEX "operaciones_adjunto_chat_adjuntoId_idx" ON "operaciones_adjunto_chat"("adjuntoId");
ALTER TABLE "operaciones_adjunto_chat" ADD CONSTRAINT "operaciones_adjunto_chat_pedidoId_fkey"
    FOREIGN KEY ("pedidoId") REFERENCES "pedidos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "operaciones_adjunto_chat" ADD CONSTRAINT "operaciones_adjunto_chat_adjuntoId_fkey"
    FOREIGN KEY ("adjuntoId") REFERENCES "adjuntos_chat"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ============================================================================================================
-- Retención de evidencias (DP-2, DP-3)
-- ============================================================================================================
CREATE TABLE "retenciones_pedido" (
    "id" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "motivo" TEXT NOT NULL,
    "alcance" TEXT NOT NULL,
    "desde" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hasta" TIMESTAMP(3) NOT NULL,
    "resueltaEn" TIMESTAMP(3),
    "estadoFinal" TEXT,
    "creadaPor" TEXT NOT NULL,
    "resueltaPor" TEXT,
    CONSTRAINT "retenciones_pedido_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "retenciones_pedido_motivo_check" CHECK (
        "motivo" IN ('reclamo', 'contracargo', 'requerimiento_legal', 'seguridad')),
    CONSTRAINT "retenciones_pedido_alcance_check" CHECK ("alcance" IN ('pedido', 'seleccion')),
    CONSTRAINT "retenciones_pedido_plazo_check" CHECK ("hasta" > "desde" AND "hasta" <= "desde" + INTERVAL '90 days'),
    CONSTRAINT "retenciones_pedido_resolucion_check" CHECK (
        ("resueltaEn" IS NULL) = ("estadoFinal" IS NULL)
        AND ("estadoFinal" IS NULL OR "estadoFinal" IN ('resuelta', 'renovada', 'vencida'))
        AND ("resueltaEn" IS NULL OR "resueltaEn" >= "desde")
        AND ("resueltaPor" IS NULL OR "resueltaEn" IS NOT NULL))
);
CREATE UNIQUE INDEX "retenciones_pedido_id_pedidoId_key" ON "retenciones_pedido"("id", "pedidoId");
CREATE INDEX "retenciones_pedido_pedidoId_resueltaEn_hasta_idx" ON "retenciones_pedido"("pedidoId", "resueltaEn", "hasta");
ALTER TABLE "retenciones_pedido" ADD CONSTRAINT "retenciones_pedido_pedidoId_fkey"
    FOREIGN KEY ("pedidoId") REFERENCES "pedidos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "retenciones_elementos" (
    "id" TEXT NOT NULL,
    "retencionId" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "adjuntoId" TEXT,
    "mensajeId" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "retenciones_elementos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "retenciones_elementos_uno_check" CHECK (("adjuntoId" IS NULL) <> ("mensajeId" IS NULL))
);
CREATE UNIQUE INDEX "retenciones_elementos_retencionId_adjuntoId_key" ON "retenciones_elementos"("retencionId", "adjuntoId");
CREATE UNIQUE INDEX "retenciones_elementos_retencionId_mensajeId_key" ON "retenciones_elementos"("retencionId", "mensajeId");
CREATE INDEX "retenciones_elementos_adjuntoId_idx" ON "retenciones_elementos"("adjuntoId");
CREATE INDEX "retenciones_elementos_mensajeId_idx" ON "retenciones_elementos"("mensajeId");
-- FK compuestas: la retención y el adjunto pertenecen al MISMO pedido que el elemento.
ALTER TABLE "retenciones_elementos" ADD CONSTRAINT "retenciones_elementos_retencionId_pedidoId_fkey"
    FOREIGN KEY ("retencionId", "pedidoId") REFERENCES "retenciones_pedido"("id", "pedidoId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "retenciones_elementos" ADD CONSTRAINT "retenciones_elementos_adjuntoId_pedidoId_fkey"
    FOREIGN KEY ("adjuntoId", "pedidoId") REFERENCES "adjuntos_chat"("id", "pedidoId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "retenciones_elementos" ADD CONSTRAINT "retenciones_elementos_mensajeId_fkey"
    FOREIGN KEY ("mensajeId") REFERENCES "chat_mensajes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================================================
-- Outbox de borrado: columnas nuevas nulas (la versión anterior no las conoce)
-- ============================================================================================================
ALTER TABLE "chat_attachment_deletion_jobs"
    ADD COLUMN "adjuntoId" TEXT,
    ADD COLUMN "reclamadoEn" TIMESTAMP(3),
    ADD COLUMN "completadoEn" TIMESTAMP(3),
    ADD COLUMN "verificarDespuesDe" TIMESTAMP(3),
    ADD COLUMN "verificadoEn" TIMESTAMP(3),
    ADD COLUMN "agotadoEn" TIMESTAMP(3);
ALTER TABLE "chat_attachment_deletion_jobs" ADD CONSTRAINT "chat_attachment_deletion_jobs_privado_check" CHECK (
    ("adjuntoId" IS NULL OR "provider" = 'cloudinary_privado')
    AND ("completadoEn" IS NULL OR "reclamadoEn" IS NOT NULL)
    AND (("completadoEn" IS NULL) = ("verificarDespuesDe" IS NULL))
    AND ("verificadoEn" IS NULL OR "completadoEn" IS NOT NULL));
CREATE INDEX "chat_attachment_deletion_jobs_adjuntoId_idx" ON "chat_attachment_deletion_jobs"("adjuntoId");
ALTER TABLE "chat_attachment_deletion_jobs" ADD CONSTRAINT "chat_attachment_deletion_jobs_adjuntoId_fkey"
    FOREIGN KEY ("adjuntoId") REFERENCES "adjuntos_chat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================================================
-- Cobertura de retención: un elemento está cubierto mientras una retención del pedido esté vigente o en gracia
-- (30 días después de su resolución o vencimiento) y lo alcance. El mensaje y su adjunto se protegen juntos: la
-- selección de cualquiera de los dos cubre a ambos.
-- ============================================================================================================
CREATE FUNCTION "fn_c3_cubierto"(p_pedido TEXT, p_mensaje TEXT, p_adjunto TEXT) RETURNS BOOLEAN
LANGUAGE sql VOLATILE AS $$
    SELECT EXISTS (
        SELECT 1
        FROM "retenciones_pedido" r
        WHERE r."pedidoId" = p_pedido
          AND LEAST(COALESCE(r."resueltaEn", r."hasta"), r."hasta") + INTERVAL '30 days' > "fn_c3_inicio_tx_utc"()
          AND (
              r."alcance" = 'pedido'
              OR EXISTS (
                  SELECT 1
                  FROM "retenciones_elementos" e
                  WHERE e."retencionId" = r."id"
                    AND (
                        (p_mensaje IS NOT NULL AND e."mensajeId" = p_mensaje)
                        OR (p_adjunto IS NOT NULL AND e."adjuntoId" = p_adjunto)
                        OR (p_mensaje IS NOT NULL AND e."adjuntoId" IN (
                            SELECT a."id" FROM "adjuntos_chat" a
                            WHERE a."pedidoId" = p_pedido
                              AND (a."mensajeId" = p_mensaje OR a."mensajeOrigenId" = p_mensaje)))
                        OR (p_adjunto IS NOT NULL AND e."mensajeId" IN (
                            SELECT COALESCE(a."mensajeId", a."mensajeOrigenId") FROM "adjuntos_chat" a
                            WHERE a."id" = p_adjunto))))))
$$;

-- ============================================================================================================
-- Triggers de adjuntos_chat: identidad inmutable, pertenencia al pedido, transiciones válidas, fencing del lease y
-- protección de evidencias. Sin variables de sesión: ninguna escritura puede saltar estas reglas.
-- ============================================================================================================
CREATE FUNCTION "fn_c3_adjunto_insertar"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW."leaseTokenPresentado" := NULL;
    IF NOT ((NEW."origen" = 'subida' AND NEW."estado" = 'admitido')
            OR (NEW."origen" = 'heredado' AND NEW."estado" = 'pendiente' AND NEW."subidoEn" IS NULL)) THEN
        RAISE EXCEPTION 'DELIGO_C3_ADJUNTO_ESTADO_INICIAL_INVALIDO';
    END IF;
    IF NEW."subidaLeaseToken" IS NOT NULL AND NEW."subidaLeaseVersion" <> 1 THEN
        RAISE EXCEPTION 'DELIGO_C3_LEASE_VERSION';
    END IF;
    IF NEW."mensajeOrigenId" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "chat_mensajes" m WHERE m."id" = NEW."mensajeOrigenId" AND m."pedidoId" = NEW."pedidoId") THEN
        RAISE EXCEPTION 'DELIGO_C3_MENSAJE_DE_OTRO_PEDIDO';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c3_adjunto_insertar" BEFORE INSERT ON "adjuntos_chat"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_adjunto_insertar"();

CREATE FUNCTION "fn_c3_adjunto_actualizar"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    ahora TIMESTAMP(3) := "fn_c3_ahora_utc"();
    vigente BOOLEAN;
    titular BOOLEAN;
    cambio_contenido BOOLEAN;
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."pedidoId" IS DISTINCT FROM OLD."pedidoId"
       OR NEW."origen" IS DISTINCT FROM OLD."origen" OR NEW."autorTipo" IS DISTINCT FROM OLD."autorTipo"
       OR NEW."autorRef" IS DISTINCT FROM OLD."autorRef" OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
       OR NEW."mensajeOrigenId" IS DISTINCT FROM OLD."mensajeOrigenId" OR NEW."creadoEn" IS DISTINCT FROM OLD."creadoEn" THEN
        RAISE EXCEPTION 'DELIGO_C3_ADJUNTO_IDENTIDAD_INMUTABLE';
    END IF;

    IF NEW."estado" IS DISTINCT FROM OLD."estado" AND NOT (
        (OLD."estado" = 'admitido' AND NEW."estado" IN ('rechazado', 'pendiente'))
        OR (OLD."estado" = 'pendiente' AND NEW."estado" IN ('vinculado', 'descartado'))
        OR (OLD."estado" = 'vinculado' AND NEW."estado" = 'eliminando')
        OR (OLD."estado" = 'eliminando' AND NEW."estado" IN ('vinculado', 'eliminado'))
        OR (OLD."estado" = 'descartado' AND NEW."estado" = 'eliminado')) THEN
        RAISE EXCEPTION 'DELIGO_C3_ADJUNTO_TRANSICION_INVALIDA';
    END IF;

    cambio_contenido := NEW."huella" IS DISTINCT FROM OLD."huella" OR NEW."sha256" IS DISTINCT FROM OLD."sha256"
        OR NEW."storageKey" IS DISTINCT FROM OLD."storageKey" OR NEW."tipo" IS DISTINCT FROM OLD."tipo"
        OR NEW."mimeType" IS DISTINCT FROM OLD."mimeType" OR NEW."bytes" IS DISTINCT FROM OLD."bytes"
        OR NEW."bytesReservados" IS DISTINCT FROM OLD."bytesReservados"
        OR NEW."ancho" IS DISTINCT FROM OLD."ancho" OR NEW."alto" IS DISTINCT FROM OLD."alto"
        OR NEW."paginas" IS DISTINCT FROM OLD."paginas" OR NEW."nombrePresentacion" IS DISTINCT FROM OLD."nombrePresentacion"
        OR NEW."subidoEn" IS DISTINCT FROM OLD."subidoEn" OR NEW."mensajeId" IS DISTINCT FROM OLD."mensajeId"
        OR NEW."vinculadoEn" IS DISTINCT FROM OLD."vinculadoEn" OR NEW."motivoRechazo" IS DISTINCT FROM OLD."motivoRechazo";

    -- Fuera de admitido/pendiente el contenido ya no cambia: sólo avanza el estado (y sus marcas de tiempo).
    IF OLD."estado" NOT IN ('admitido', 'pendiente') AND cambio_contenido THEN
        RAISE EXCEPTION 'DELIGO_C3_ADJUNTO_CONTENIDO_INMUTABLE';
    END IF;

    -- Fencing del lease (condición 4): quien confirma debe presentar el token vigente; una solicitud con el lease
    -- vencido no confirma, y no puede tocar la fila de su sucesora porque el token cambió.
    IF OLD."estado" IN ('admitido', 'pendiente') THEN
        vigente := OLD."subidaLeaseToken" IS NOT NULL AND OLD."subidaLeaseHasta" > ahora;
        titular := vigente AND NEW."leaseTokenPresentado" IS NOT NULL
            AND NEW."leaseTokenPresentado" = OLD."subidaLeaseToken";

        IF NEW."subidaLeaseToken" IS NOT NULL AND NEW."subidaLeaseToken" IS DISTINCT FROM OLD."subidaLeaseToken" THEN
            -- Toma del lease por una sucesora: sólo vencido, versión +1 y sin ningún otro cambio en la misma escritura.
            IF vigente THEN
                RAISE EXCEPTION 'DELIGO_C3_LEASE_VIGENTE';
            END IF;
            IF NEW."subidaLeaseVersion" <> OLD."subidaLeaseVersion" + 1 THEN
                RAISE EXCEPTION 'DELIGO_C3_LEASE_VERSION';
            END IF;
            IF cambio_contenido OR NEW."estado" IS DISTINCT FROM OLD."estado"
               OR NEW."descartadoEn" IS DISTINCT FROM OLD."descartadoEn" THEN
                RAISE EXCEPTION 'DELIGO_C3_LEASE_TOMA_CON_CAMBIOS';
            END IF;
        ELSE
            IF NEW."subidaLeaseVersion" <> OLD."subidaLeaseVersion" THEN
                RAISE EXCEPTION 'DELIGO_C3_LEASE_VERSION';
            END IF;
            -- Renovación (mismo token, otro vencimiento): sólo la titular vigente.
            IF NEW."subidaLeaseToken" IS NOT NULL AND NEW."subidaLeaseHasta" IS DISTINCT FROM OLD."subidaLeaseHasta"
               AND NOT titular THEN
                RAISE EXCEPTION 'DELIGO_C3_LEASE_NO_TITULAR';
            END IF;
            IF NEW."estado" IN ('rechazado', 'descartado') AND NEW."estado" IS DISTINCT FROM OLD."estado" THEN
                -- Abandono: la titular vigente o, con el lease vencido o ausente, el barrido o el fin de una retención.
                -- Sólo cambia el estado (y su motivo o fecha): el objeto y sus datos quedan como estaban.
                IF vigente AND NOT titular THEN
                    RAISE EXCEPTION 'DELIGO_C3_LEASE_NO_TITULAR';
                END IF;
                IF cambio_contenido AND (
                    NEW."motivoRechazo" IS NOT DISTINCT FROM OLD."motivoRechazo"
                    OR (to_jsonb(NEW) - 'motivoRechazo' - 'estado' - 'descartadoEn' - 'subidaLeaseToken'
                        - 'subidaLeaseHasta' - 'leaseTokenPresentado')
                       IS DISTINCT FROM (to_jsonb(OLD) - 'motivoRechazo' - 'estado' - 'descartadoEn'
                        - 'subidaLeaseToken' - 'subidaLeaseHasta' - 'leaseTokenPresentado')) THEN
                    RAISE EXCEPTION 'DELIGO_C3_ABANDONO_CON_CAMBIOS';
                END IF;
            ELSIF cambio_contenido OR NEW."estado" IS DISTINCT FROM OLD."estado" THEN
                -- Confirmación (pendiente, subidoEn, vinculado) o cualquier cambio de contenido: sólo la titular vigente.
                IF NOT titular THEN
                    RAISE EXCEPTION 'DELIGO_C3_LEASE_NO_TITULAR';
                END IF;
            ELSIF NEW."subidaLeaseToken" IS NULL AND OLD."subidaLeaseToken" IS NOT NULL AND vigente AND NOT titular THEN
                -- Liberación del lease sin cambio de estado: sólo la titular, o cuando ya venció.
                RAISE EXCEPTION 'DELIGO_C3_LEASE_NO_TITULAR';
            END IF;
        END IF;
    END IF;
    NEW."leaseTokenPresentado" := NULL;

    -- Pertenencia (condición 2): el mensaje vinculado es del mismo pedido que el adjunto.
    IF NEW."mensajeId" IS NOT NULL AND NEW."mensajeId" IS DISTINCT FROM OLD."mensajeId" AND NOT EXISTS (
        SELECT 1 FROM "chat_mensajes" m WHERE m."id" = NEW."mensajeId" AND m."pedidoId" = NEW."pedidoId") THEN
        RAISE EXCEPTION 'DELIGO_C3_MENSAJE_DE_OTRO_PEDIDO';
    END IF;

    -- Retención frente a borrado (condición 8). Bloqueo compartido del pedido: espera a una retención en curso, que
    -- toma el pedido FOR UPDATE, y después la ve.
    IF OLD."estado" = 'vinculado' AND NEW."estado" = 'eliminando' THEN
        PERFORM 1 FROM "pedidos" WHERE "id" = NEW."pedidoId" FOR KEY SHARE;
        IF "fn_c3_cubierto"(NEW."pedidoId", NEW."mensajeId", NEW."id") THEN
            RAISE EXCEPTION 'DELIGO_C3_EVIDENCIA_RETENIDA';
        END IF;
    END IF;
    -- La reversión por retención sólo vale antes del reclamo del worker (punto irreversible).
    IF OLD."estado" = 'eliminando' AND NEW."estado" = 'vinculado' AND EXISTS (
        SELECT 1 FROM "chat_attachment_deletion_jobs" j WHERE j."adjuntoId" = NEW."id" AND j."reclamadoEn" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_C3_BORRADO_YA_RECLAMADO';
    END IF;
    -- Eliminado sólo tras un borrado reclamado por el worker.
    IF NEW."estado" = 'eliminado' AND OLD."estado" <> 'eliminado' AND NOT EXISTS (
        SELECT 1 FROM "chat_attachment_deletion_jobs" j WHERE j."adjuntoId" = NEW."id" AND j."reclamadoEn" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_C3_BORRADO_SIN_RECLAMO';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c3_adjunto_actualizar" BEFORE UPDATE ON "adjuntos_chat"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_adjunto_actualizar"();

CREATE FUNCTION "fn_c3_adjunto_eliminar_fila"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."estado" NOT IN ('rechazado', 'descartado', 'eliminado') THEN
        RAISE EXCEPTION 'DELIGO_C3_ADJUNTO_NO_PURGABLE';
    END IF;
    IF OLD."estado" <> 'rechazado' THEN
        PERFORM 1 FROM "pedidos" WHERE "id" = OLD."pedidoId" FOR KEY SHARE;
        IF "fn_c3_cubierto"(OLD."pedidoId", COALESCE(OLD."mensajeId", OLD."mensajeOrigenId"), OLD."id") THEN
            RAISE EXCEPTION 'DELIGO_C3_EVIDENCIA_RETENIDA';
        END IF;
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER "c3_adjunto_eliminar_fila" BEFORE DELETE ON "adjuntos_chat"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_adjunto_eliminar_fila"();

-- ============================================================================================================
-- Triggers de chat_mensajes: pedidoId inmutable (sostiene la pertenencia) y protección del contenido retenido. Sólo
-- se dispara cuando cambia una columna de contenido; la marca de lectura y el enmascarado (clienteId) no los tocan.
-- ============================================================================================================
CREATE FUNCTION "fn_c3_mensaje_pedido_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."pedidoId" IS DISTINCT FROM OLD."pedidoId" THEN
        RAISE EXCEPTION 'DELIGO_C3_MENSAJE_PEDIDO_INMUTABLE';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c3_mensaje_pedido_inmutable" BEFORE UPDATE OF "pedidoId" ON "chat_mensajes"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_mensaje_pedido_inmutable"();

CREATE FUNCTION "fn_c3_mensaje_proteger_contenido"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."texto" IS NOT DISTINCT FROM OLD."texto" AND NEW."imagenUrl" IS NOT DISTINCT FROM OLD."imagenUrl"
       AND NEW."archivoUrl" IS NOT DISTINCT FROM OLD."archivoUrl"
       AND NEW."archivoNombre" IS NOT DISTINCT FROM OLD."archivoNombre"
       AND NEW."archivoTipo" IS NOT DISTINCT FROM OLD."archivoTipo" THEN
        RETURN NEW;
    END IF;
    PERFORM 1 FROM "pedidos" WHERE "id" = OLD."pedidoId" FOR KEY SHARE;
    IF NOT "fn_c3_cubierto"(OLD."pedidoId", OLD."id", NULL) THEN
        RETURN NEW;
    END IF;
    -- Única escritura sobre un mensaje retenido: limpiar los punteros públicos de un heredado ya migrado a privado
    -- y vinculado (el contenido sigue preservado en adjuntos_chat). El texto nunca cambia.
    IF NEW."texto" IS NOT DISTINCT FROM OLD."texto"
       AND NEW."imagenUrl" IS NULL AND NEW."archivoUrl" IS NULL
       AND NEW."archivoNombre" IS NULL AND NEW."archivoTipo" IS NULL
       AND EXISTS (
           SELECT 1 FROM "adjuntos_chat" a
           WHERE a."mensajeOrigenId" = OLD."id" AND a."mensajeId" = OLD."id" AND a."estado" = 'vinculado') THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'DELIGO_C3_EVIDENCIA_RETENIDA';
END;
$$;
CREATE TRIGGER "c3_mensaje_proteger_contenido"
    BEFORE UPDATE OF "texto", "imagenUrl", "archivoUrl", "archivoNombre", "archivoTipo" ON "chat_mensajes"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_mensaje_proteger_contenido"();

CREATE FUNCTION "fn_c3_mensaje_proteger_borrado"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM "pedidos" WHERE "id" = OLD."pedidoId" FOR KEY SHARE;
    IF "fn_c3_cubierto"(OLD."pedidoId", OLD."id", NULL) THEN
        RAISE EXCEPTION 'DELIGO_C3_EVIDENCIA_RETENIDA';
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER "c3_mensaje_proteger_borrado" BEFORE DELETE ON "chat_mensajes"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_mensaje_proteger_borrado"();

-- ============================================================================================================
-- Triggers de retención: creación serializada con el pedido (FOR UPDATE), datos inmutables, sin borrar ni achicar
-- una retención en efecto, elementos sólo del mismo pedido.
-- ============================================================================================================
CREATE FUNCTION "fn_c3_retencion_insertar"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM "pedidos" WHERE "id" = NEW."pedidoId" FOR UPDATE;
    IF NEW."resueltaEn" IS NOT NULL THEN
        RAISE EXCEPTION 'DELIGO_C3_RETENCION_NACE_RESUELTA';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c3_retencion_insertar" BEFORE INSERT ON "retenciones_pedido"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_retencion_insertar"();

CREATE FUNCTION "fn_c3_retencion_actualizar"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."pedidoId" IS DISTINCT FROM OLD."pedidoId"
       OR NEW."motivo" IS DISTINCT FROM OLD."motivo" OR NEW."alcance" IS DISTINCT FROM OLD."alcance"
       OR NEW."desde" IS DISTINCT FROM OLD."desde" OR NEW."hasta" IS DISTINCT FROM OLD."hasta"
       OR NEW."creadaPor" IS DISTINCT FROM OLD."creadaPor" THEN
        RAISE EXCEPTION 'DELIGO_C3_RETENCION_INMUTABLE';
    END IF;
    IF OLD."resueltaEn" IS NOT NULL AND (
        NEW."resueltaEn" IS DISTINCT FROM OLD."resueltaEn" OR NEW."estadoFinal" IS DISTINCT FROM OLD."estadoFinal"
        OR NEW."resueltaPor" IS DISTINCT FROM OLD."resueltaPor") THEN
        RAISE EXCEPTION 'DELIGO_C3_RETENCION_INMUTABLE';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c3_retencion_actualizar" BEFORE UPDATE ON "retenciones_pedido"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_retencion_actualizar"();

CREATE FUNCTION "fn_c3_retencion_eliminar_fila"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF LEAST(COALESCE(OLD."resueltaEn", OLD."hasta"), OLD."hasta") + INTERVAL '30 days' > "fn_c3_inicio_tx_utc"() THEN
        RAISE EXCEPTION 'DELIGO_C3_RETENCION_EN_EFECTO';
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER "c3_retencion_eliminar_fila" BEFORE DELETE ON "retenciones_pedido"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_retencion_eliminar_fila"();

CREATE FUNCTION "fn_c3_retencion_elemento_insertar"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM "pedidos" WHERE "id" = NEW."pedidoId" FOR UPDATE;
    IF NOT EXISTS (
        SELECT 1 FROM "retenciones_pedido" r
        WHERE r."id" = NEW."retencionId" AND r."pedidoId" = NEW."pedidoId"
          AND r."resueltaEn" IS NULL AND r."hasta" > "fn_c3_inicio_tx_utc"()) THEN
        RAISE EXCEPTION 'DELIGO_C3_RETENCION_NO_VIGENTE';
    END IF;
    IF NEW."mensajeId" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "chat_mensajes" m WHERE m."id" = NEW."mensajeId" AND m."pedidoId" = NEW."pedidoId") THEN
        RAISE EXCEPTION 'DELIGO_C3_MENSAJE_DE_OTRO_PEDIDO';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c3_retencion_elemento_insertar" BEFORE INSERT ON "retenciones_elementos"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_retencion_elemento_insertar"();

CREATE FUNCTION "fn_c3_retencion_elemento_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'DELIGO_C3_RETENCION_INMUTABLE';
END;
$$;
CREATE TRIGGER "c3_retencion_elemento_inmutable" BEFORE UPDATE ON "retenciones_elementos"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_retencion_elemento_inmutable"();

CREATE FUNCTION "fn_c3_retencion_elemento_eliminar_fila"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "retenciones_pedido" r
        WHERE r."id" = OLD."retencionId"
          AND LEAST(COALESCE(r."resueltaEn", r."hasta"), r."hasta") + INTERVAL '30 days' > "fn_c3_inicio_tx_utc"()) THEN
        RAISE EXCEPTION 'DELIGO_C3_RETENCION_EN_EFECTO';
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER "c3_retencion_elemento_eliminar_fila" BEFORE DELETE ON "retenciones_elementos"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_retencion_elemento_eliminar_fila"();

-- ============================================================================================================
-- Trigger del outbox: el reclamo (reclamadoEn) es el punto irreversible del borrado; sólo vale para un adjunto en
-- eliminando no cubierto o en descartado, y nunca se deshace. Un job privado reclamado no se borra sin verificar.
-- ============================================================================================================
CREATE FUNCTION "fn_c3_job_actualizar"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    adjunto RECORD;
BEGIN
    IF NEW."adjuntoId" IS DISTINCT FROM OLD."adjuntoId" THEN
        RAISE EXCEPTION 'DELIGO_C3_JOB_ADJUNTO_INMUTABLE';
    END IF;
    IF OLD."reclamadoEn" IS NOT NULL AND NEW."reclamadoEn" IS DISTINCT FROM OLD."reclamadoEn" THEN
        RAISE EXCEPTION 'DELIGO_C3_RECLAMO_IRREVERSIBLE';
    END IF;
    IF OLD."reclamadoEn" IS NULL AND NEW."reclamadoEn" IS NOT NULL AND NEW."adjuntoId" IS NOT NULL THEN
        SELECT a."id", a."pedidoId", a."estado", a."mensajeId" INTO adjunto
        FROM "adjuntos_chat" a WHERE a."id" = NEW."adjuntoId";
        PERFORM 1 FROM "pedidos" WHERE "id" = adjunto."pedidoId" FOR KEY SHARE;
        SELECT a."id", a."pedidoId", a."estado", a."mensajeId" INTO adjunto
        FROM "adjuntos_chat" a WHERE a."id" = NEW."adjuntoId";
        IF adjunto."estado" NOT IN ('eliminando', 'descartado') THEN
            RAISE EXCEPTION 'DELIGO_C3_RECLAMO_ESTADO_INVALIDO';
        END IF;
        IF adjunto."estado" = 'eliminando' AND "fn_c3_cubierto"(adjunto."pedidoId", adjunto."mensajeId", adjunto."id") THEN
            RAISE EXCEPTION 'DELIGO_C3_EVIDENCIA_RETENIDA';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c3_job_actualizar" BEFORE UPDATE ON "chat_attachment_deletion_jobs"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_job_actualizar"();

CREATE FUNCTION "fn_c3_job_eliminar_fila"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."adjuntoId" IS NOT NULL AND OLD."reclamadoEn" IS NOT NULL AND OLD."verificadoEn" IS NULL THEN
        RAISE EXCEPTION 'DELIGO_C3_JOB_SIN_VERIFICAR';
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER "c3_job_eliminar_fila" BEFORE DELETE ON "chat_attachment_deletion_jobs"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_job_eliminar_fila"();

COMMIT;
