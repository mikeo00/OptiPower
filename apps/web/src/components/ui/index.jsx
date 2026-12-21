import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../Icon.jsx';
import { useLocale } from '../../lib/LocaleContext.jsx';
export { LocaleProvider } from '../../lib/LocaleContext.jsx';

export function Button({ children, variant = 'secondary', size = 'md', className = '', ...props }) {
  const { t } = useLocale();
  return <button className={`button button-${variant} button-${size} ${className}`} type="button" {...props}>{typeof children === 'string' ? t(children) : children}</button>;
}

export function IconButton({ label, children, className = '', ...props }) {
  const { t } = useLocale();
  return <button className={`icon-button ${className}`} type="button" aria-label={t(label)} title={t(label)} {...props}>{children}</button>;
}

export function Badge({ children, tone = 'neutral', dot = false, className = '' }) {
  const { t } = useLocale();
  return <span className={`badge badge-${tone} ${className}`}>{dot && <i />} {typeof children === 'string' ? t(children) : children}</span>;
}

export function Card({ children, className = '', ...props }) {
  return <section className={`card ${className}`} {...props}>{children}</section>;
}

export function Select({ label, id, value, onChange, options, className = '', ...props }) {
  const { t } = useLocale();
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return <label className={`field ${className}`} htmlFor={inputId}>{label && <span className="field-label">{t(label)}</span>}<span className="select-wrap"><select id={inputId} value={value} onChange={onChange} {...props}>{options.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}</select><Icon name="chevron" size={15} /></span></label>;
}

export function TextInput({ label, id, className = '', ...props }) {
  const { t } = useLocale();
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const inputProps = { ...props, ...(typeof props.placeholder === 'string' ? { placeholder: t(props.placeholder) } : {}) };
  return <label className={`field ${className}`} htmlFor={inputId}>{label && <span className="field-label">{t(label)}</span>}<input className="text-input" id={inputId} {...inputProps} /></label>;
}

export function Tabs({ tabs, value, onChange, label = 'Page sections' }) {
  const { t } = useLocale();
  function handleKeyDown(event, index) {
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    else return;
    event.preventDefault();
    onChange(tabs[nextIndex].value);
    document.getElementById(`tab-${tabs[nextIndex].value}`)?.focus();
  }
  return <div className="tabs" role="tablist" aria-label={t(label)}>{tabs.map((tab, index) => <button key={tab.value} id={`tab-${tab.value}`} className={`tab ${value === tab.value ? 'tab-active' : ''}`} type="button" role="tab" aria-selected={value === tab.value} aria-controls={`panel-${tab.value}`} tabIndex={value === tab.value ? 0 : -1} onKeyDown={(event) => handleKeyDown(event, index)} onClick={() => onChange(tab.value)}>{t(tab.label)}</button>)}</div>;
}

export function EmptyState({ icon = 'spark', title, description, action }) {
  const { t } = useLocale();
  return <div className="empty-state"><span className="empty-state-icon"><Icon name={icon} size={22} /></span><h3>{t(title)}</h3><p>{t(description)}</p>{action}</div>;
}

export function Skeleton({ className = '' }) {
  return <span aria-hidden="true" className={`skeleton ${className}`} />;
}

export function Tooltip({ label, children }) {
  const { t } = useLocale();
  return <span className="tooltip" tabIndex="0" aria-label={t(label)} data-tooltip={t(label)}>{children}</span>;
}

export function Popover({ label, icon, badge, children, className = '' }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => { if (!rootRef.current?.contains(event.target)) setOpen(false); };
    const closeOnEscape = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', closeOnEscape); };
  }, [open]);
  return <div className={`popover ${className}`} ref={rootRef}>
    <button className="icon-button popover-trigger" type="button" aria-label={label} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((current) => !current)}>{icon}{badge && <i className="trigger-dot" />}</button>
    {open && <div className="popover-panel" id={panelId} role="region" aria-label={label}>{typeof children === 'function' ? children({ close: () => setOpen(false) }) : children}</div>}
  </div>;
}

export function Modal({ open, title, description, children, onClose, className = '' }) {
  const { t } = useLocale();
  const titleId = useId();
  const panelRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusable = () => [...panelRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]')];
    const firstField = panelRef.current?.querySelector('input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
    (firstField ?? panelRef.current?.querySelector('button, [tabindex="0"]'))?.focus();
    const handleKeys = (event) => {
      if (event.key === 'Escape') onCloseRef.current?.();
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) return;
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1).focus(); }
      else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus(); }
    };
    document.addEventListener('keydown', handleKeys);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', handleKeys); previousFocus?.focus?.(); };
  }, [open]);
  if (!open) return null;
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onCloseRef.current?.(); }}>
    <section className={`modal ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panelRef}>
      <div className="modal-heading"><div><h2 id={titleId}>{t(title)}</h2>{description && <p>{t(description)}</p>}</div><IconButton label="Close dialog" onClick={() => onCloseRef.current?.()}><Icon name="close" /></IconButton></div>
      {children}
    </section>
  </div>;
}

export function Drawer({ open, title, children, onClose }) {
  return <Modal open={open} title={title} onClose={onClose} className="drawer-modal">{children}</Modal>;
}

export function ConfirmDialog({ open, title, description, confirmLabel = 'Confirm', onConfirm, onClose }) {
  return <Modal open={open} title={title} description={description} onClose={onClose} className="confirm-modal"><div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={onConfirm}>{confirmLabel}</Button></div></Modal>;
}

export function Toast({ message, onDismiss }) {
  useEffect(() => { const timeout = window.setTimeout(onDismiss, 3600); return () => window.clearTimeout(timeout); }, [message, onDismiss]);
  return <div className="toast" role="status" aria-live="polite"><Icon name="checkCircle" size={18} /><span>{message}</span><IconButton label="Dismiss notification" onClick={onDismiss}><Icon name="close" size={16} /></IconButton></div>;
}

export function DataTable({ columns, rows, emptyTitle, emptyDescription }) {
  const { t } = useLocale();
  if (!rows.length) return <Card><EmptyState title={emptyTitle} description={emptyDescription} /></Card>;
  return <div className="table-wrap"><table className="data-table"><thead><tr>{columns.map((column) => <th key={column.key} scope="col">{t(column.label)}</th>)}</tr></thead><tbody>{rows.map((row) => <tr key={row.id}>{columns.map((column) => <td key={column.key}>{column.render ? column.render(row) : row[column.key]}</td>)}</tr>)}</tbody></table></div>;
}
