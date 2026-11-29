/**
 * A chapter-scoped search could not run on rantai-kb (route switched off
 * between resolution and search, or the remote failed). Thrown by
 * kb-retrieval.ts instead of falling back to the old engine, which cannot
 * narrow to a chapter; the chat and practice paths answer it with a 503.
 *
 * Its own module so callers can test for it without importing the
 * retrieval layer (which test files mock wholesale).
 */
export class ChapterScopeUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ChapterScopeUnavailableError"
  }
}
