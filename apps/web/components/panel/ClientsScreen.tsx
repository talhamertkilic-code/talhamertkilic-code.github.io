'use client';

import { ClientList } from './ClientList';
import { LockedFeature } from './LockedFeature';
import { usePanel } from './PanelContext';

/**
 * The client list, or - on a package without client delivery - why it is not
 * there. The API answers the same way for a Solo firm: an empty list and a
 * refused write, which is the product working rather than an error.
 */
export function ClientsScreen() {
  const panel = usePanel();
  if (!panel.allows('clients')) {
    return <LockedFeature feature="clients" />;
  }
  return <ClientList />;
}
