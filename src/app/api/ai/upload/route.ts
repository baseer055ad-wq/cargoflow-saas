import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { gateAiAgent } from "@/lib/ai/flags";
import { checkDailyLimit, recordUsage, usageLimitResponse } from "@/lib/ai/usage";
import { extractFromFile, assertUploadAllowed } from "@/lib/ai/ocr";
import { extractFromText, type WorkspaceDocType } from "@/lib/ai/extract";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/ai/upload
 * Upload one or more files, extract text/fields, and create an extraction draft.
 *
 * Flow:
 *  1. Auth + AI feature gate (document agent)
 *  2. Daily upload/OCR limits
 *  3. Server-side upload to private bucket `ai-uploads` (path: {user_id}/...)
 *  4. Extract text via OCR/pdf-parse/exceljs
 *  5. Run deterministic extraction for the detected/selected doc type
 *  6. Create `ai_document_drafts` row with extracted fields + mapping + issues
 *  7. Return draft ID + preview for the UI
 */
export async function POST(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = context.user.id;

  // 1) Feature gate
  const gate = await gateAiAgent(userId, "document");
  if (!gate.allowed) {
    return NextResponse.json({ ok: false, error: gate.code, message: gate.message }, { status: gate.status });
  }

  // 2) Parse form data
  const form = await request.formData();
  const files = form.getAll("files") as File[];
  const DOC_TYPES: WorkspaceDocType[] = [
    "commercial", "proforma", "packing", "bl", "gd", "do", "booking", "origin",
  ];
  const rawDocType = String(form.get("docType") || "commercial") as WorkspaceDocType;
  const docType: WorkspaceDocType = DOC_TYPES.includes(rawDocType) ? rawDocType : "commercial";

  if (!files.length) {
    return NextResponse.json({ error: "No files uploaded" }, { status: 400 });
  }

  // 3) Limits
  const uploadCheck = await checkDailyLimit(userId, "file_upload", gate.flags?.maxUploadsPerDay ?? 20, files.length);
  if (!uploadCheck.allowed) return usageLimitResponse("file_upload", uploadCheck);

  const deadline = Date.now() + 42000;
  const review = new Set<string>();
  const problems = new Set<string>();
  // Charge OCR only for pages that actually need it. Digital pages use no OCR.
  const ocrLimit = gate.flags?.maxOcrPagesPerDay ?? 40;

  // 4) Process each file
  const supabase = await createClient();
  const uploadResults: Array<{ id: string; fileName: string; text: string; kind: string }> = [];

  for (const file of files) {
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Upload to storage (server-side)
    assertUploadAllowed(file.type, buffer.byteLength);
    const storagePath = `${userId}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;

    const { data: uploadData, error: uploadErr } = await supabase.storage
      .from("ai-uploads")
      .upload(storagePath, buffer, { contentType: file.type, upsert: false });

    if (uploadErr) {
      console.error("[AI upload] storage error:", uploadErr);
      return NextResponse.json({ error: "Upload failed" }, { status: 500 });
    }

    // Record upload row
    const { data: uploadRow } = await supabase
      .from("ai_uploads")
      .insert({
        user_id: userId,
        bucket: "ai-uploads",
        storage_path: storagePath,
        file_name: file.name,
        mime_type: file.type,
        size_bytes: buffer.byteLength,
        status: "processing",
      })
      .select()
      .single();

    // Extract text
    if (!uploadRow) return NextResponse.json({error:"Could not register upload."}, {status:500});
    await recordUsage({userId, agent:"document", kind:"file_upload", units:1});
    let limitResponse: NextResponse | undefined;
    let extracted: Awaited<ReturnType<typeof extractFromFile>>;
    try {
      extracted = await extractFromFile({
        buffer, mimeType:file.type, fileName:file.name, deadline,
        beforeOcr: async () => {
          const check = await checkDailyLimit(userId,"ocr_page",ocrLimit,1);
          if (!check.allowed) {
            limitResponse = usageLimitResponse("ocr_page",check);
            throw new Error("OCR limit reached");
          }
          await recordUsage({userId,agent:"document",kind:"ocr_page",units:1});
        },
      });
    } catch (err) {
      const message = limitResponse ? "OCR page limit reached." :
        err instanceof Error && /^(Split PDFs|Split scans|Processing limit|OCR timed out)/.test(err.message)
          ? "Document processing limit reached. Try a smaller batch."
          : "Cannot read this document. Check the file type, resolution and password protection.";
      await supabase.from("ai_uploads").update({status:"failed",error:message}).eq("id",uploadRow.id);
      return limitResponse ?? NextResponse.json({error:message}, {status:422});
    }
    if (extracted.review) review.add(extracted.review);
    if (extracted.warning) problems.add(extracted.warning);

    // Update upload row with extracted text
    await supabase
      .from("ai_uploads")
      .update({
        status: extracted.warning ? "failed" : "processed",
        extracted_text: extracted.text,
        page_count: extracted.pageCount ?? null,
        error: extracted.warning ?? null,
      })
      .eq("id", uploadRow!.id);

    uploadResults.push({
      id: uploadRow!.id,
      fileName: file.name,
      text: extracted.text,
      kind: extracted.kind,
    });

  }

  // 5) Combine extracted text from all files
  const combinedText = uploadResults.map((r) => r.text).join("\n\n--- FILE BREAK ---\n\n");

  // 6) Deterministic extraction
  const result = extractFromText(combinedText, docType);

  for (const message of problems) result.issues.push({kind:"invalid", field:"source", severity:"error", message});
  for (const message of review) result.issues.push({kind:"uncertain", field:"source", severity:"warning", message});

  // 7) Create draft. Drafts with mandatory-field errors stay in `draft`
  // until resolved; complete extractions go straight to `awaiting_review`.
  const hasErrors = result.issues.some((i) => i.severity === "error");
  const { data: draft } = await supabase
    .from("ai_document_drafts")
    .insert({
      user_id: userId,
      tool: docType,
      status: hasErrors ? "draft" : "awaiting_review",
      source_upload_ids: uploadResults.map((r) => r.id),
      extracted: result.extracted,
      mapping: result.mapping,
      issues: result.issues,
      confidence: result.confidence,
    })
    .select()
    .single();

  return NextResponse.json({
    draft: {
      id: draft!.id,
      tool: docType,
      status: draft!.status,
      extracted: result.extracted,
      mapping: result.mapping,
      confidence: result.confidence,
      issues: result.issues,
      overallConfidence: result.overallConfidence,
      sourceFiles: uploadResults.map((r) => ({ id: r.id, fileName: r.fileName })),
    },
  });
}

/** PATCH /api/ai/upload — persist approval of a draft after invoice creation. */
export async function PATCH(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = context.user.id;

  const gate = await gateAiAgent(userId, "document");
  if (!gate.allowed) {
    return NextResponse.json({ ok: false, error: gate.code, message: gate.message }, { status: gate.status });
  }

  const body = await request.json().catch(() => ({}));
  const draftId = typeof body.draftId === "string" ? body.draftId : "";
  const invoiceId = typeof body.invoiceId === "string" ? body.invoiceId : "";
  if (!draftId || !invoiceId) {
    return NextResponse.json({ error: "draftId and invoiceId are required" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: draft } = await supabase
    .from("ai_document_drafts")
    .select("id, user_id, tool")
    .eq("id", draftId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!draft) {
    return NextResponse.json({ error: "Draft not found" }, { status: 404 });
  }

  const { data: updated, error } = await supabase
    .from("ai_document_drafts")
    .update({
      status: "approved",
      approved_at: new Date().toISOString(),
      converted_entity: "sales_invoice",
      converted_id: invoiceId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", draftId)
    .eq("user_id", userId)
    .select()
    .single();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, draft: updated });
}

function averageConfidence(confidence: unknown): number {
  if (!confidence || typeof confidence !== "object") return 0;
  const values = Object.values(confidence as Record<string, unknown>)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

/** GET /api/ai/upload — list recent drafts for this user */
export async function GET() {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("ai_document_drafts")
    .select("*")
    .eq("user_id", context.user.id)
    .order("created_at", { ascending: false })
    .limit(50);

  const drafts = (data ?? []).map((d) => ({
    ...d,
    overallConfidence: averageConfidence((d as { confidence?: unknown }).confidence),
  }));
  return NextResponse.json({ drafts });
}
