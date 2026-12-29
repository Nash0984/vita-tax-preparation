import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  Select,
  Spinner,
} from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';

interface DocumentRecord {
  id?: string;
  originalFilename?: string;
  documentType?: string;
  status?: string;
  reviewStatus?: string;
  createdAt?: string;
  byteSize?: number;
}

interface DocumentRequest {
  id?: string;
  documentType?: string;
  status?: string;
  dueDate?: string;
  notes?: string;
}

const DOCUMENT_TYPES = [
  { value: 'w2', label: 'W-2' },
  { value: '1099-int', label: '1099-INT (interest)' },
  { value: '1099-nec', label: '1099-NEC (contract work)' },
  { value: '1095-a', label: '1095-A (Marketplace)' },
  { value: 'identity', label: 'Identity or eligibility document' },
  { value: 'other', label: 'Other tax document' },
];

export default function VitaDocuments() {
  const [documents, setDocuments] = useState<DocumentRecord[] | null>(null);
  const [requests, setRequests] = useState<DocumentRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [documentType, setDocumentType] = useState('w2');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadPhase, setUploadPhase] = useState<string | null>(null);
  const [requestId, setRequestId] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeXhrRef = useRef<XMLHttpRequest | null>(null);
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [documentResult, requestResult] = await Promise.all([
        api.get<{ documents?: DocumentRecord[] }>('/api/tax/documents'),
        api.get<{ requests?: DocumentRequest[] }>('/api/tax/document-requests'),
      ]);
      if (!mountedRef.current) return;
      setDocuments(documentResult.documents ?? []);
      setRequests(requestResult.requests ?? []);
    } catch (reason) {
      if (!mountedRef.current) return;
      setError(errorMessage(reason));
      setDocuments([]);
      setRequests([]);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      activeXhrRef.current?.abort();
      activeXhrRef.current = null;
    };
  }, [load]);

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    setSelectedFile(event.target.files?.[0] ?? null);
    setUploadError(null);
  }

  async function startUpload() {
    if (!selectedFile) {
      setUploadError('Choose a document before uploading.');
      return;
    }
    setUploading(true);
    setUploadError(null);
    setUploadProgress(0);
    try {
      setUploadPhase('Requesting a secure upload URL…');
      const signed = await api.post<{
        uploadURL: string;
        objectPath: string;
        uploadCapability: string;
      }>(
        '/api/tax/documents/upload-url',
        {
          name: selectedFile.name,
          size: selectedFile.size,
          contentType: selectedFile.type || 'application/octet-stream',
        },
      );
      setUploadPhase('Uploading securely…');
      await putFile(signed.uploadURL, selectedFile, (progress) => {
        if (mountedRef.current) setUploadProgress(progress);
      });
      setUploadPhase('Registering document…');
       await api.post('/api/tax/documents', {
         ...(requestId ? { requestId } : {}),
        documentType,
        originalFilename: selectedFile.name,
        contentType: selectedFile.type || 'application/octet-stream',
        byteSize: selectedFile.size,
        objectPath: signed.objectPath,
        uploadCapability: signed.uploadCapability,
      });
      if (!mountedRef.current) return;
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setRequestId('');
      setUploadProgress(null);
      setUploadPhase('Upload complete.');
      await load();
    } catch (reason) {
      if (!mountedRef.current) return;
      setUploadError(errorMessage(reason));
      setUploadPhase(null);
    } finally {
      if (mountedRef.current) setUploading(false);
    }
  }

  function putFile(
    uploadURL: string,
    file: File,
    onProgress: (percent: number) => void,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      activeXhrRef.current = request;
      request.open('PUT', uploadURL);
      request.setRequestHeader(
        'Content-Type',
        file.type || 'application/octet-stream',
      );
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      request.onload = () => {
        activeXhrRef.current = null;
        if (request.status >= 200 && request.status < 300) resolve();
        else reject(new Error(`Secure upload failed (${request.status}).`));
      };
      request.onerror = () => {
        activeXhrRef.current = null;
        reject(new Error('Secure upload could not reach storage.'));
      };
      request.onabort = () => {
        activeXhrRef.current = null;
        reject(new Error('Secure upload was cancelled.'));
      };
      request.send(file);
    });
  }

  return (
    <>
      <Helmet>
        <title>Documents - VITA Tax Filing</title>
        <meta name="description" content="Submit and track VITA tax documents." />
      </Helmet>
      <div className="page-stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h1 className="page-title">Tax documents</h1>
            <p className="muted">
              Documents are visible to your VITA team. Upload only through a
              configured secure upload flow.
            </p>
          </div>
          <Button variant="secondary" onClick={() => void load()} disabled={uploading}>
            Refresh
          </Button>
        </div>

        {error ? (
          <Alert tone="warning" title="Document service unavailable">
            {error}
          </Alert>
        ) : null}

        <Card title="Add a document">
          <Input
            ref={fileInputRef}
            label="Choose a file"
            type="file"
            id="upload-file"
            data-testid="input-document-file"
            onChange={chooseFile}
          />
          <Select
            label="Document type"
            options={DOCUMENT_TYPES}
            value={documentType}
            data-testid="select-document-type"
            onChange={(event) => setDocumentType(event.target.value)}
          />
          <Select
            label="Document request (optional)"
            placeholder="Not fulfilling a specific request"
            options={requests
              ?.filter((request) => request.status !== 'fulfilled')
              .map((request) => ({
                value: request.id ?? '',
                label: request.documentType ?? 'Requested document',
              })) ?? []}
            value={requestId}
            onChange={(event) => setRequestId(event.target.value)}
          />
          {selectedFile ? (
            <p className="muted" data-testid="text-selected-document">
              Selected: {selectedFile.name} ({selectedFile.size.toLocaleString()} bytes)
            </p>
          ) : null}
          {uploadError ? (
            <Alert tone="warning" title="Upload could not start">
              {uploadError}
            </Alert>
          ) : null}
          <Button onClick={() => void startUpload()} loading={uploading} data-testid="button-upload-document">
            Upload securely
          </Button>
          {uploadPhase ? <p className="ui-hint" role="status">{uploadPhase}</p> : null}
          {uploadProgress !== null ? (
            <progress
              value={uploadProgress}
              max={100}
              aria-label="Document upload progress"
              data-testid="progress-document-upload"
            >
              {uploadProgress}%
            </progress>
          ) : null}
        </Card>

        <Card title="Requests from your VITA team">
          {requests === null ? <Spinner label="Loading document requests" /> : null}
          {requests?.length === 0 ? (
            <p className="muted">No document requests have been recorded.</p>
          ) : null}
          {requests?.map((request, index) => (
            <div key={request.id ?? index} data-testid={`document-request-${request.id ?? index}`}>
              <strong>{request.documentType ?? 'Document'}</strong>
              <Badge tone={request.status === 'fulfilled' ? 'success' : 'warning'}>
                {request.status ?? 'requested'}
              </Badge>
              {request.notes ? <p>{request.notes}</p> : null}
              {request.dueDate ? <p className="muted">Due {request.dueDate}</p> : null}
            </div>
          ))}
        </Card>

        <Card title="Submitted documents">
          {documents === null ? <Spinner label="Loading documents" /> : null}
          {documents?.length === 0 ? (
            <p className="muted">No documents have been submitted.</p>
          ) : null}
          {documents?.map((document, index) => (
            <div key={document.id ?? index} data-testid={`document-record-${document.id ?? index}`}>
              <strong>{document.originalFilename ?? 'Submitted document'}</strong>
              <Badge tone={document.reviewStatus === 'accepted' ? 'success' : 'neutral'}>
                {document.reviewStatus ?? document.status ?? 'uploaded'}
              </Badge>
              <p className="muted">
                Type: {document.documentType ?? 'not specified'}
                {document.byteSize ? ` · ${document.byteSize.toLocaleString()} bytes` : ''}
              </p>
              {document.id ? (
                <a
                  href={`${import.meta.env.BASE_URL.replace(/\/$/, '')}/api/tax/documents/${encodeURIComponent(document.id)}/file`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open authenticated file
                </a>
              ) : null}
            </div>
          ))}
        </Card>
      </div>
    </>
  );
}