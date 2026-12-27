import { NextResponse } from "next/server";
import { findRepeatDetection } from "@/lib/cctv/repeatDetection";
import { prisma } from "@/lib/db/prisma";
import { withoutCctvTokens } from "@/lib/cctv/evidenceUrl";
import crypto from "node:crypto";
import { CCTV_TOKEN, fetchSnapshotCaptureDate, matchesToken } from "@/lib/cctv/client";
import { notifyCctvAlert, notifyCctvStaff } from "@/lib/push/notify";
import { dailyReportText, type PeopleReport } from "@/lib/cctv/peopleFormat";
import { salesDigest } from "@/lib/cctv/shopSales";

function verifyToken(request: Request, rawBody?: string): boolean {
  // 1. Cek Header X-CCTV-Token
  const customHeader = request.headers.get("x-cctv-token");
  if (matchesToken(customHeader)) {
    return true;
  }

  // 2. Cek Header Authorization: Bearer <token>
  const authHeader = request.headers.get("authorization") || "";
  const match = authHeader.match(/^Bearer\s+([^\s]+)$/i);
  if (match && matchesToken(match[1])) {
    return true;
  }

  // 3. Cek Opsional HMAC-SHA256 Signature jika ada
  const signatureHeader = request.headers.get("x-cctv-signature");
  if (signatureHeader && rawBody && CCTV_TOKEN) {
    try {
      const expectedSig =
        "sha256=" +
        crypto.createHmac("sha256", CCTV_TOKEN).update(rawBody).digest("hex");
      const sigBuf = Buffer.from(signatureHeader);
      const expBuf = Buffer.from(expectedSig);
      if (
        sigBuf.length === expBuf.length &&
        crypto.timingSafeEqual(sigBuf, expBuf)
      ) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

export interface CctvWebhookPayload {
  event_id?: string;
  event_type: "packing_completed" | "anomaly" | "camera_offline" | "desk_empty" | string;
  severity?: "info" | "warning" | "critical" | string;
  title?: string;
  message?: string;
  occurred_at?: string;
  evidence_url?: string;
  clip_url?: string;
  camera?: {
    id?: number | string;
    name?: string;
    location?: string;
  };
  data?: {
    label_id?: number | string;
    incident_id?: number | string;
    invoice_number?: string;
    customer_name?: string;
    source_label?: string;
    slm_reference?: string;
    packing_completed_at?: string;
    evidence_url?: string;
    clip_url?: string;
    [key: string]: unknown;
  };
}

export async function POST(request: Request) {
  const rawBody = await request.text().catch(() => "");
  if (!verifyToken(request, rawBody)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let payload: CctvWebhookPayload;
  try {
    payload = withoutCctvTokens(JSON.parse(rawBody || "{}"));
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON format in request body" },
      { status: 400 }
    );
  }

  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    !payload.event_type ||
    typeof payload.event_type !== "string" ||
    !payload.event_type.trim()
  ) {
    return NextResponse.json(
      { error: "Invalid payload: event_type is required" },
      { status: 400 }
    );
  }

  try {
    // Dua kejadian ini hanya notifikasi; datanya tetap di server CCTV.
    if (payload.event_type === "staff_candidate" || payload.event_type === "people_daily_report") {
      const report = payload.data as unknown as PeopleReport | undefined;
      const complete = Array.isArray(report?.admins) && Array.isArray(report?.packing) && Boolean(report?.packing_unnamed)
        && [report?.from, report?.to].every((day) => /^\d{4}-\d{2}-\d{2}$/.test(String(day)));
      if (payload.event_type === "people_daily_report" && !complete) {
        return NextResponse.json({ error: "Invalid payload: data laporan tidak lengkap" }, { status: 400 });
      }
      let body = payload.message?.trim() || "Ada wajah yang perlu diberi nama.";
      if (payload.event_type === "people_daily_report") {
        const sales = await salesDigest(report!.from, report!.to).catch((error) => {
          console.error("[cctv] nota untuk laporan gagal dibaca:", error instanceof Error ? error.message : error);
          return null;
        });
        // Tanpa data kamera dan tanpa nota berarti toko tutup.
        if (!report!.has_events && sales?.notes === 0) {
          return NextResponse.json({ status: "skipped", received_id: payload.event_id || null, event_type: payload.event_type });
        }
        body = dailyReportText(report!, sales);
      }
      await notifyCctvStaff({
        title: payload.title?.trim() || "Laporan CCTV",
        body,
        tag: `cctv-${payload.event_id || payload.event_type}`,
      });
      return NextResponse.json({ status: "ok", received_id: payload.event_id || null, event_type: payload.event_type });
    }

    const { event_id, event_type, severity, title, message, occurred_at, camera, data } = payload;

    // Prioritaskan timestamp fisik penangkapan kamera/deteksi label:
    // 1. packing_completed_at spesifik
    // 2. detected_at / captured_at / label_created_at / created_at dari data CCTV
    // 3. Header Last-Modified dari URL snapshot bukti (jika tersedia)
    // 4. occurred_at payload
    // 5. Fallback ke new Date()
    let physicalCaptureDate: Date | null = null;
    const rawCandidateTime =
      data?.packing_completed_at ||
      (data as any)?.detected_at ||
      (data as any)?.captured_at ||
      (data as any)?.label_created_at ||
      (data as any)?.created_at;

    if (rawCandidateTime) {
      const parsed = new Date(String(rawCandidateTime));
      if (!isNaN(parsed.getTime())) {
        physicalCaptureDate = parsed;
      }
    }

    if (!physicalCaptureDate) {
      const candidateEvidenceUrl =
        data?.evidence_url ? String(data.evidence_url) :
        payload.evidence_url ? String(payload.evidence_url) : null;
      const snapshotDate = await fetchSnapshotCaptureDate(candidateEvidenceUrl, data?.label_id);
      if (snapshotDate) {
        physicalCaptureDate = snapshotDate;
      }
    }

    if (!physicalCaptureDate && occurred_at) {
      const parsed = new Date(occurred_at);
      if (!isNaN(parsed.getTime())) {
        physicalCaptureDate = parsed;
      }
    }

    const safePhysicalTime = physicalCaptureDate || new Date();
    const eventTime = occurred_at ? new Date(occurred_at) : safePhysicalTime;
    const safeEventTime = isNaN(eventTime.getTime()) ? safePhysicalTime : eventTime;

    switch (event_type) {
      case "packing_completed": {
        const invoiceNumber = data?.invoice_number ? String(data.invoice_number).trim() : "";
        const slmReference = data?.slm_reference ? String(data.slm_reference).trim() : "";

        if (invoiceNumber || slmReference) {
          const sales = await prisma.salesRecord.findFirst({
            where: {
              OR: [
                ...(slmReference ? [{ id: slmReference }] : []),
                ...(invoiceNumber
                  ? [{ transactionNumber: invoiceNumber }, { id: invoiceNumber }]
                  : []),
              ],
            },
            include: { deliveryOrder: true },
          });

          const safePackedDate = safePhysicalTime;

          if (sales) {
            // 1. Update status packing di SalesRecord
            await prisma.salesRecord.update({
              where: { id: sales.id },
              data: { doPackingStatus: "sudah" },
            });

            // 2. Update DeliveryOrder jika ada
            if (sales.deliveryOrder) {
              await prisma.deliveryOrder.update({
                where: { id: sales.deliveryOrder.id },
                data: {
                  packingStatus: "sudah",
                  packedAt: sales.deliveryOrder.packedAt || safePackedDate,
                  packedByNameSnapshot:
                    sales.deliveryOrder.packedByNameSnapshot || "CCTV Auto-Packing",
                },
              });
            }

            // 3. Catat di AuditLog
            await prisma.auditLog.create({
              data: {
                id: crypto.randomUUID(),
                entityType: sales.deliveryOrder ? "delivery_order" : "sales",
                entityId: sales.deliveryOrder ? sales.deliveryOrder.id : sales.id,
                action: "cctv_packing_sync",
                userId: "integration:cctv",
                userNameSnapshot: "CCTV Auto-Packing",
                userRoleSnapshot: "OWNER",
                reason:
                  message ||
                  title ||
                  `Packing selesai terdeteksi otomatis oleh CCTV (Invoice #${invoiceNumber || sales.id})`,
                afterValue: {
                  event_id,
                  event_type,
                  invoice_number: invoiceNumber,
                  customer_name: data?.customer_name || sales.customerName,
                  camera,
                  packed_at: safePackedDate,
                  cctv_label_id: data?.label_id,
                  evidence_url:
                    data?.evidence_url ? String(data.evidence_url) :
                    payload.evidence_url ? String(payload.evidence_url) : null,
                },
              },
            });
          }

          const resolvedEvidenceUrl =
            data?.evidence_url ? String(data.evidence_url) :
            payload.evidence_url ? String(payload.evidence_url) : null;

          // 4. Catat di tabel CctvDetectionLog. Paket yang sama dalam 12 jam memperbarui catatan lama.
          const repeat = await findRepeatDetection({ eventType: "packing_completed", salesRecordId: sales?.id, invoiceNumber: invoiceNumber || null });
          if (repeat) {
            await prisma.cctvDetectionLog.update({
              where: { id: repeat.id },
              data: {
                evidenceUrl: resolvedEvidenceUrl || repeat.evidenceUrl,
                screenshotPhotoUrl: resolvedEvidenceUrl || repeat.screenshotPhotoUrl,
              },
            });
          } else await prisma.cctvDetectionLog.create({
            data: {
              cctvLabelId: data?.label_id ? Number(data.label_id) : null,
              invoiceNumber: invoiceNumber || null,
              customerName: data?.customer_name || sales?.customerName || null,
              sourceLabel: data?.source_label ? String(data.source_label) : null,
              slmReference: slmReference || (sales ? sales.id : null),
              salesRecordId: sales ? sales.id : null,
              deliveryOrderId: sales?.deliveryOrder ? sales.deliveryOrder.id : null,
              cameraId: camera?.id ? Number(camera.id) : null,
              cameraName: camera?.name || null,
              cameraLocation: camera?.location || null,
              eventType: "packing_completed",
              severity: severity || "info",
              packingStatus: "completed",
              matchStatus: sales ? "matched" : "unmatched",
              firstSeenAt: safePhysicalTime,
              packingCompletedAt: safePackedDate,
              evidenceUrl: resolvedEvidenceUrl,
              screenshotPhotoUrl: resolvedEvidenceUrl,
              rawPayload: payload as any,
              notes:
                message ||
                title ||
                `Packing selesai di ${camera?.name || "Kamera CCTV"}`,
            },
          });
        }
        break;
      }

      case "anomaly":
      case "restricted_entry": {
        const resolvedEvidenceUrl =
          data?.evidence_url ? String(data.evidence_url) :
          payload.evidence_url ? String(payload.evidence_url) : null;
        const resolvedClipUrl =
          data?.clip_url ? String(data.clip_url) :
          payload.clip_url ? String(payload.clip_url) : null;

        // Catat insiden anomali (barang keluar jalur packing / indikasi kehilangan)
        await prisma.auditLog.create({
          data: {
            id: crypto.randomUUID(),
            entityType: "cctv_incident",
            entityId: event_id || `anomaly-${Date.now()}`,
            action: event_type === "restricted_entry" ? "cctv_restricted_entry" : "cctv_anomaly_alert",
            userId: "integration:cctv",
            userNameSnapshot: "CCTV Security AI",
            userRoleSnapshot: "OWNER",
            reason: title ? `${title}: ${message || ""}` : (message || (event_type === "restricted_entry" ? "Ada orang di area terlarang CCTV" : "Anomali terdeteksi di area packing CCTV")),
            afterValue: {
              event_id,
              severity: severity || "critical",
              camera,
              occurred_at: safeEventTime,
              incident_id: data?.incident_id,
              reason: data?.reason || message || title,
              item_count: data?.item_count,
              evidence_url: resolvedEvidenceUrl,
              clip_url: resolvedClipUrl,
              data: data || null,
            } as any,
          },
        });

        await prisma.cctvDetectionLog.create({
          data: {
            cctvLabelId: data?.label_id ? Number(data.label_id) : (data?.incident_id ? Number(data.incident_id) : null),
            invoiceNumber: data?.invoice_number ? String(data.invoice_number) : null,
            customerName: data?.customer_name ? String(data.customer_name) : null,
            sourceLabel: data?.source_label ? String(data.source_label) : null,
            cameraId: camera?.id ? Number(camera.id) : null,
            cameraName: camera?.name || null,
            cameraLocation: camera?.location || null,
            eventType: event_type,
            severity: severity || "critical",
            packingStatus: event_type,
            matchStatus: "review",
            firstSeenAt: safePhysicalTime,
            packingCompletedAt: safePhysicalTime,
            evidenceUrl: resolvedEvidenceUrl,
            rawPayload: payload as any,
            notes: (data?.reason as string) || message || title || "Anomali terdeteksi di area packing CCTV",
          },
        });
        void notifyCctvAlert({ eventId: event_id, title, message, cameraName: camera?.name });
        break;
      }

      case "camera_offline": {
        // Catat insiden kamera terputus
        await prisma.auditLog.create({
          data: {
            id: crypto.randomUUID(),
            entityType: "cctv_camera",
            entityId: camera?.name || (camera?.id ? String(camera.id) : "camera"),
            action: "cctv_camera_offline",
            userId: "integration:cctv",
            userNameSnapshot: "CCTV Health Monitor",
            userRoleSnapshot: "OWNER",
            reason: title ? `${title}: ${message || ""}` : (message || "Kamera CCTV terputus atau offline"),
            afterValue: {
              event_id,
              severity: severity || "warning",
              camera,
              occurred_at: safeEventTime,
            },
          },
        });

        await prisma.cctvDetectionLog.create({
          data: {
            cameraId: camera?.id ? Number(camera.id) : null,
            cameraName: camera?.name || null,
            cameraLocation: camera?.location || null,
            eventType: "camera_offline",
            severity: severity || "warning",
            packingStatus: "camera_offline",
            matchStatus: "review",
            firstSeenAt: safeEventTime,
            rawPayload: payload as any,
            notes: message || title || "Kamera CCTV terputus atau offline",
          },
        });
        void notifyCctvAlert({ eventId: event_id, title, message, cameraName: camera?.name });
        break;
      }

      case "desk_empty": {
        // Catat meja packing kosong melampaui batas toleransi
        await prisma.auditLog.create({
          data: {
            id: crypto.randomUUID(),
            entityType: "cctv_desk",
            entityId: camera?.name || (camera?.id ? String(camera.id) : "desk"),
            action: "cctv_desk_empty",
            userId: "integration:cctv",
            userNameSnapshot: "CCTV Productivity Monitor",
            userRoleSnapshot: "OWNER",
            reason: title ? `${title}: ${message || ""}` : (message || "Petugas meja packing tidak terdeteksi"),
            afterValue: {
              event_id,
              severity: severity || "warning",
              camera,
              occurred_at: safeEventTime,
            },
          },
        });

        await prisma.cctvDetectionLog.create({
          data: {
            cameraId: camera?.id ? Number(camera.id) : null,
            cameraName: camera?.name || null,
            cameraLocation: camera?.location || null,
            eventType: "desk_empty",
            severity: severity || "warning",
            packingStatus: "desk_empty",
            matchStatus: "review",
            firstSeenAt: safeEventTime,
            rawPayload: payload as any,
            notes: message || title || "Petugas meja packing tidak terdeteksi",
          },
        });
        break;
      }

      default: {
        // Event tipe lain (misal custom event)
        await prisma.auditLog.create({
          data: {
            id: crypto.randomUUID(),
            entityType: "cctv_event",
            entityId: event_id || `event-${Date.now()}`,
            action: "cctv_generic_event",
            userId: "integration:cctv",
            userNameSnapshot: "CCTV System",
            userRoleSnapshot: "OWNER",
            reason: title ? `${title}: ${message || ""}` : (message || `Event CCTV: ${event_type}`),
            afterValue: {
              event_id,
              event_type,
              severity,
              camera,
              data: data || null,
            } as any,
          },
        });
        break;
      }
    }

    return NextResponse.json(
      { status: "ok", received_id: event_id || null, event_type },
      { status: 200 }
    );
  } catch (error) {
    console.error("CCTV Events Webhook Error:", error);
    return NextResponse.json(
      {
        error: "Internal Server Error",
        message: error instanceof Error ? error.message : "Terjadi kesalahan internal",
      },
      { status: 500 }
    );
  }
}
