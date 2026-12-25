import { createContext, useContext } from 'react';
import { PageLoader } from '../ui';

/**
 * Loading state of a panel screen's data. The desktop panels show the spinner; the partner app (src/vendor-app)
 * provides screen-shaped skeletons by kind, because app loading states are skeletons.
 *   <PanelLoading kind="form|stats|list" />
 */
export const PanelLoadingContext = createContext(null);
export function PanelLoading({ kind = 'list' }) {
  const skeletons = useContext(PanelLoadingContext);
  return skeletons?.[kind] || <PageLoader />;
}
