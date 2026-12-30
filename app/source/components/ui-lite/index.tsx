/**
 * ui-lite - a tiny, accessible component library with no external UI deps.
 */

import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import './ui-lite.css';

/* ------------------------------------------------------------------ Button */

type ButtonVariant = 'primary' | 'secondary' | 'danger';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  block?: boolean;
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  block,
  loading,
  disabled,
  children,
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  const classes = [
    'ui-btn',
    `ui-btn-${variant}`,
    block ? 'ui-btn-block' : '',
    className || '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      type={type}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? (
        <>
          <span
            className="spinner"
            aria-hidden="true"
            style={{ width: 16, height: 16 }}
          />
          <span>{typeof children === 'string' ? children : 'Working…'}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
}

/* -------------------------------------------------------------------- Card */

export interface CardProps {
  title?: ReactNode;
  children: ReactNode;
  className?: string;
  as?: 'div' | 'section' | 'article';
  titleId?: string;
}

export function Card({
  title,
  children,
  className,
  as = 'section',
  titleId,
}: CardProps) {
  const Tag = as;
  return (
    <Tag className={['ui-card', className || ''].filter(Boolean).join(' ')}>
      {title ? (
        <h2 className="ui-card-title" id={titleId}>
          {title}
        </h2>
      ) : null}
      {children}
    </Tag>
  );
}

/* ------------------------------------------------------------------- Badge */

type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: BadgeTone;
  children: ReactNode;
}) {
  return <span className={`ui-badge ui-badge-${tone}`}>{children}</span>;
}

/* ------------------------------------------------------------------- Input */

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    label,
    hint,
    error,
    required,
    id,
    ...rest
  },
  ref,
) {
  const autoId = useId();
  const inputId = id || autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="ui-field">
      <label className="ui-label" htmlFor={inputId}>
        {label}
        {required ? (
          <span className="ui-required" aria-hidden="true">
            {' '}
            *
          </span>
        ) : null}
      </label>
      {hint ? (
        <span className="ui-hint" id={hintId}>
          {hint}
        </span>
      ) : null}
      <input
        ref={ref}
        id={inputId}
        className="ui-input"
        required={required}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        aria-required={required || undefined}
        {...rest}
      />
      {error ? (
        <span className="ui-error-text" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
});

/* ---------------------------------------------------------------- Textarea */

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
}

export function Textarea({
  label,
  hint,
  error,
  required,
  id,
  ...rest
}: TextareaProps) {
  const autoId = useId();
  const inputId = id || autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="ui-field">
      <label className="ui-label" htmlFor={inputId}>
        {label}
        {required ? (
          <span className="ui-required" aria-hidden="true">
            {' '}
            *
          </span>
        ) : null}
      </label>
      {hint ? (
        <span className="ui-hint" id={hintId}>
          {hint}
        </span>
      ) : null}
      <textarea
        id={inputId}
        className="ui-textarea"
        required={required}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        aria-required={required || undefined}
        {...rest}
      />
      {error ? (
        <span className="ui-error-text" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ Select */

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  options: SelectOption[];
  placeholder?: string;
}

export function Select({
  label,
  hint,
  error,
  required,
  options,
  placeholder,
  id,
  ...rest
}: SelectProps) {
  const autoId = useId();
  const inputId = id || autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="ui-field">
      <label className="ui-label" htmlFor={inputId}>
        {label}
        {required ? (
          <span className="ui-required" aria-hidden="true">
            {' '}
            *
          </span>
        ) : null}
      </label>
      {hint ? (
        <span className="ui-hint" id={hintId}>
          {hint}
        </span>
      ) : null}
      <select
        id={inputId}
        className="ui-select"
        required={required}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        aria-required={required || undefined}
        {...rest}
      >
        {placeholder ? <option value="">{placeholder}</option> : null}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </option>
        ))}
      </select>
      {error ? (
        <span className="ui-error-text" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/* ----------------------------------------------------------------- Checkbox */

export interface CheckboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type'
> {
  label: ReactNode;
  error?: string;
}

export function Checkbox({ label, error, id, ...rest }: CheckboxProps) {
  const autoId = useId();
  const inputId = id || autoId;
  const errorId = error ? `${inputId}-error` : undefined;
  return (
    <div className="ui-field">
      <div className="ui-checkbox-field">
        <input
          type="checkbox"
          id={inputId}
          aria-describedby={errorId}
          aria-invalid={error ? true : undefined}
          {...rest}
        />
        <label htmlFor={inputId}>{label}</label>
      </div>
      {error ? (
        <span className="ui-error-text" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------- Alert */

type AlertTone = 'info' | 'success' | 'warning' | 'danger';

const ALERT_FALLBACK_LABELS: Record<AlertTone, string> = {
  info: 'Information',
  success: 'Success',
  warning: 'Warning',
  danger: 'Error',
};

export function Alert({
  tone = 'info',
  title,
  children,
}: {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
}) {
  const titleId = useId();
  const role =
    tone === 'danger' ? 'alert' : tone === 'success' ? 'status' : 'region';
  const regionLabelProps =
    role === 'region'
      ? title
        ? { 'aria-labelledby': titleId }
        : { 'aria-label': ALERT_FALLBACK_LABELS[tone] }
      : undefined;
  return (
    <div className={`ui-alert ui-alert-${tone}`} role={role} {...regionLabelProps}>
      {title ? (
        <p className="ui-alert-title" id={titleId}>
          {title}
        </p>
      ) : null}
      {children ? <div>{children}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------- Modal */

export interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keep Tab and Shift+Tab inside an open dialog (WCAG 2.4.3 focus order). */
function keepFocusInside(e: KeyboardEvent, dialog: HTMLElement | null): void {
  if (!dialog) return;
  const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const leaving = e.shiftKey
    ? active === first || active === dialog
    : active === last;
  if (!leaving && dialog.contains(active)) return;
  e.preventDefault();
  (e.shiftKey ? last : first).focus();
}

export function Modal({ open, title, onClose, children, actions }: ModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    previouslyFocusedRef.current = document.activeElement as HTMLElement | null;
    const hasNativeModal = typeof dialog.showModal === 'function';
    if (hasNativeModal && !dialog.open) {
      dialog.showModal();
    } else if (!hasNativeModal) {
      dialog.setAttribute('open', '');
    }
    const onKey = (e: KeyboardEvent) => {
      if (hasNativeModal) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
      if (e.key === 'Tab') keepFocusInside(e, dialog);
    };
    if (!hasNativeModal) {
      document.addEventListener('keydown', onKey);
    }
    const frameId = requestAnimationFrame(() => {
      if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) {
        dialogRef.current.focus();
      }
    });
    return () => {
      cancelAnimationFrame(frameId);
      if (!hasNativeModal) {
        document.removeEventListener('keydown', onKey);
        dialog.removeAttribute('open');
      } else if (dialog.open && typeof dialog.close === 'function') {
        dialog.close();
      }
      const prev = previouslyFocusedRef.current;
      if (prev && prev.isConnected) {
        prev.focus();
      }
      previouslyFocusedRef.current = null;
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      className="ui-modal"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        onCloseRef.current();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCloseRef.current();
      }}
    >
      <div className="ui-modal-content">
        <h2 className="ui-modal-title" id={titleId}>
          {title}
        </h2>
        <div>{children}</div>
        {actions ? <div className="ui-modal-actions">{actions}</div> : null}
      </div>
    </dialog>
  );
}

/* ------------------------------------------------------------------- Toast */

type ToastTone = 'info' | 'success' | 'error';

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}

interface ToastContextValue {
  push: (message: string, tone?: ToastTone) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);
const TOAST_AUTO_DISMISS_MS = 6000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timersRef = useRef<
    Map<number, { timer?: number; remaining: number; startedAt: number }>
  >(new Map());
  const pausedRef = useRef(false);

  const clearTimer = useCallback((id: number) => {
    const entry = timersRef.current.get(id);
    if (entry?.timer !== undefined) {
      window.clearTimeout(entry.timer);
      entry.timer = undefined;
    }
  }, []);

  const remove = useCallback(
    (id: number) => {
      clearTimer(id);
      timersRef.current.delete(id);
      setToasts((cur) => cur.filter((t) => t.id !== id));
    },
    [clearTimer],
  );

  const scheduleDismiss = useCallback(
    (id: number, delayMs: number) => {
      clearTimer(id);
      const entry = {
        timer: undefined as number | undefined,
        remaining: delayMs,
        startedAt: Date.now(),
      };
      if (!pausedRef.current) {
        entry.timer = window.setTimeout(() => remove(id), delayMs);
      }
      timersRef.current.set(id, entry);
    },
    [clearTimer, remove],
  );

  const pauseAll = useCallback(() => {
    if (pausedRef.current) return;
    pausedRef.current = true;
    const now = Date.now();
    timersRef.current.forEach((entry) => {
      if (entry.timer !== undefined) {
        window.clearTimeout(entry.timer);
        entry.timer = undefined;
        entry.remaining = Math.max(250, entry.remaining - (now - entry.startedAt));
      }
    });
  }, []);

  const resumeAll = useCallback(() => {
    if (!pausedRef.current) return;
    pausedRef.current = false;
    const now = Date.now();
    timersRef.current.forEach((entry, id) => {
      if (entry.timer === undefined) {
        entry.startedAt = now;
        entry.timer = window.setTimeout(() => remove(id), entry.remaining);
      }
    });
  }, [remove]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((entry) => {
        if (entry.timer !== undefined) window.clearTimeout(entry.timer);
      });
      timers.clear();
    };
  }, []);

  const push = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      const id = nextId.current++;
      setToasts((cur) => [...cur, { id, tone, message }]);
      scheduleDismiss(id, TOAST_AUTO_DISMISS_MS);
    },
    [scheduleDismiss],
  );

  const value = useMemo<ToastContextValue>(
    () => ({
      push,
      success: (m) => push(m, 'success'),
      error: (m) => push(m, 'error'),
      info: (m) => push(m, 'info'),
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="ui-toast-region no-print"
        aria-live="polite"
        aria-atomic="false"
        onMouseEnter={pauseAll}
        onMouseLeave={resumeAll}
        onFocus={pauseAll}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            resumeAll();
          }
        }}
      >
        {toasts.map((t) => (
          <div key={t.id} className={`ui-toast ui-toast-${t.tone}`}>
            <span>{t.message}</span>
            <button
              type="button"
              className="ui-toast-close"
              aria-label="Dismiss message"
              onClick={() => remove(t.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within a ToastProvider');
  return ctx;
}

/* --------------------------------------------------------------- Spinner */

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="center-viewport" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span className="visually-hidden">{label}</span>
    </div>
  );
}
