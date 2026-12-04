'use client';

import { ClientList } from './ClientList';
import { LockedFeature } from './LockedFeature';
import { usePanel } from './PanelContext';

/**
 * The client list, or - for a firm without client delivery, which since
 * 2026-10-05 means a lapsed subscription - why it is not there. The API answers
 * the same way: an empty list and a refused write.
 */
export function ClientsScreen() {
  const panel = usePanel();
  if (!panel.allows('clients')) {
    return <LockedFeature feature="clients" />;
  }
  return <ClientList />;
}
