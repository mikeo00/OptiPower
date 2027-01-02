import { useState } from 'react';
import { apiRequest } from '../lib/api.js';
import { ConfirmDialog } from './ui/index.jsx';

/** Asks before recording a payment. `invoice` needs an id and a description of what is paid. */
export function PayInvoiceDialog({ invoice, onClose, onPaid, onError }) {
  const [paying, setPaying] = useState(false);
  async function pay() {
    if (paying) return;
    setPaying(true);
    try {
      await apiRequest(`/providers/invoices/${invoice.id}/pay`, { method: 'PATCH' });
      onPaid();
    } catch (cause) {
      onError(cause.message || 'Unable to pay monthly check.');
    } finally {
      setPaying(false);
      onClose();
    }
  }
  return <ConfirmDialog
    open={Boolean(invoice)}
    title="Pay this monthly check?"
    description={invoice ? <>{invoice.description} <span>OptiPower records the payment but does not move any money.</span></> : ''}
    confirmLabel="Pay"
    onClose={onClose}
    onConfirm={pay}
  />;
}
