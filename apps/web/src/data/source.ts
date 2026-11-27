import type {
  Document,
  DocumentDetailReply,
  DocumentListReply,
  DocumentType,
  ReviewRequest,
  Value,
  VersionDetailReply,
  VersionListReply,
} from "@lomi/contracts";

/**
 * Everything the page asks for. Two versions exist: `api.ts` (the real API under /api)
 * and `sample.ts` (sample data kept in memory). `index.ts` picks one.
 */
export interface DataSource {
  listDocuments(): Promise<DocumentListReply>;
  getDocument(id: string): Promise<DocumentDetailReply>;
  createDocument(file: File, type: DocumentType, title?: string): Promise<Document>;
  /** `isNew` is false when the file is the same as the newest version (the API answers 200, not 201). */
  uploadVersion(id: string, file: File): Promise<{ document: Document; isNew: boolean }>;
  retry(id: string): Promise<Document>;
  review(valueId: string, request: ReviewRequest): Promise<Value>;
  listVersions(id: string): Promise<VersionListReply>;
  getVersion(id: string, version: number): Promise<VersionDetailReply>;
}

/** A review refused because the document has a newer version (409). */
export class OutOfDateError extends Error {}
