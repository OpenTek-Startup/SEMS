"use client";

import { useRef, useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  ACCEPTED_FILES,
  DOCUMENT_KINDS,
  MAX_DOCUMENT_BYTES,
  formatBytes,
  useDownloadStudentDocumentMutation,
  useGetStudentDocumentsQuery,
  useRemoveStudentDocumentMutation,
  useUploadStudentDocumentMutation,
  type StudentDocument,
} from "@/lib/api/studentFileApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { Notice, dangerButton, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

/**
 * Documents of the student file (FR-ID-03): birth certificate, photo,
 * reports… as PDF, PNG or JPEG up to 3 MB. Medical documents are visible only
 * with the health permission. The school's storage use is shown.
 */
export default function StudentDocumentsPanel({ studentId }: { studentId: string }) {
  const canSee = useCan(PERMISSIONS.studentView);
  const canEdit = useCan(PERMISSIONS.studentEdit);
  const canHealth = useCan(PERMISSIONS.healthEdit);
  const docs = useGetStudentDocumentsQuery(studentId, { skip: !canSee });
  const [upload, uploading] = useUploadStudentDocumentMutation();
  const [download] = useDownloadStudentDocumentMutation();
  const [remove] = useRemoveStudentDocumentMutation();
  const [kind, setKind] = useState("birth_certificate");
  const [message, setMessage] = useState<Message>(null);
  const input = useRef<HTMLInputElement>(null);
  if (!canSee) return null;
  const d = docs.data;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = input.current?.files?.[0];
    if (!file) {
      setMessage({ kind: "error", text: "Choose a file first." });
      return;
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      setMessage({ kind: "error", text: `This file is ${formatBytes(file.size)}: a document is at most ${formatBytes(MAX_DOCUMENT_BYTES)}.` });
      return;
    }
    try {
      await upload({ studentId, kind, file }).unwrap();
      if (input.current) input.current.value = "";
      setMessage({ kind: "ok", text: `${file.name} added to the file.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function open(doc: StudentDocument) {
    try {
      const href = await download({ studentId, id: doc.id }).unwrap();
      const a = document.createElement("a");
      a.href = href;
      a.download = doc.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function drop(doc: StudentDocument) {
    if (!window.confirm(`Remove ${doc.fileName} from the student file?`)) return;
    try {
      await remove({ studentId, id: doc.id }).unwrap();
      setMessage({ kind: "ok", text: `${doc.fileName} removed.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <section aria-labelledby="docs-title" className="rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="docs-title" className="text-lg font-semibold">
          Documents
        </h3>
        {d && (
          <span className="text-xs text-muted">
            School storage: {formatBytes(d.storage.used)}
            {d.storage.quota !== null ? ` of ${formatBytes(d.storage.quota)}` : " (no limit)"}
          </span>
        )}
      </div>
      {docs.error && (
        <p role="alert" className="mt-3 text-sm text-err">
          {apiErrorMessage(docs.error)}
        </p>
      )}
      {d && d.documents.length === 0 && <p className="mt-3 text-sm text-muted">No document yet.</p>}
      {d && d.documents.length > 0 && (
        <ul className="mt-3 divide-y divide-line text-sm">
          {d.documents.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <span>
                <strong>{doc.kindLabel}</strong> · {doc.fileName}
                <span className="block text-xs text-muted">
                  {formatBytes(doc.sizeBytes)} · added by {doc.uploadedBy} on {new Date(doc.uploadedAt).toLocaleDateString()}
                </span>
              </span>
              <span className="flex gap-2">
                <button type="button" className={smallButton} onClick={() => void open(doc)}>
                  Download
                </button>
                {canEdit && (doc.kind !== "medical" || canHealth) && (
                  <button type="button" className={dangerButton} onClick={() => void drop(doc)}>
                    Remove
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {d && d.hiddenMedical > 0 && (
        <p className="mt-2 text-xs text-muted">
          {d.hiddenMedical} medical document{d.hiddenMedical === 1 ? " is" : "s are"} confidential.
        </p>
      )}
      {canEdit && (
        <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border border-line p-3">
          <label className="block text-xs font-medium text-muted">
            What it is
            <select className="mt-1 h-10 rounded-lg border border-line bg-white px-2 text-sm" value={kind} onChange={(e) => setKind(e.target.value)}>
              {DOCUMENT_KINDS.filter((k) => k.code !== "medical" || canHealth).map((k) => (
                <option key={k.code} value={k.code}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-muted">
            File (PDF, PNG or JPEG, up to 3 MB)
            <input ref={input} type="file" accept={ACCEPTED_FILES} className="mt-1 block text-sm" />
          </label>
          <button type="submit" className={smallPrimaryButton} disabled={uploading.isLoading}>
            {uploading.isLoading ? "Sending…" : "Add to the file"}
          </button>
        </form>
      )}
      <Notice message={message} />
    </section>
  );
}
