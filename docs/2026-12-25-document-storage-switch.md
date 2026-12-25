# Document storage switch

Document upload signed URLs come from a Replit sidecar at `127.0.0.1:1106`. Off Replit that call fails with a connection error and the upload page showed a generic failure.

`VITA_DOCUMENT_STORAGE` now picks the storage mode (`app/server/platform/objectStorage.ts`):

| Setting | Mode |
|---|---|
| `replit` | Replit sidecar, as before. Needs `PRIVATE_OBJECT_DIR`. |
| `disabled` | Upload and download answer 503 `DOCUMENT_STORAGE_UNAVAILABLE`: "Document upload is not available in this deployment." No network call is made. |
| unset | `replit` when `PRIVATE_OBJECT_DIR` is set (existing deployments keep working), otherwise `disabled`. |
| any other value | `disabled`. |

A demo deployment outside Replit sets `VITA_DOCUMENT_STORAGE=disabled`. The documents page shows the 503 message through the existing error display.

Not done: a storage backend that works outside Replit (Neon large objects, S3 compatible, filesystem). Each would need its own integrity and retention design, so it waits for a decision on where real documents live.
