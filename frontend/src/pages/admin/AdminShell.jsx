import { Navigate, useNavigate } from 'react-router';
import { PanelLayout } from '../../components/layout/PanelLayout';
import { useAdminNav } from './adminNav';
import { switchAdminMode } from '../../lib/mode';
import { PanelLogin } from '../../components/panel/PanelLogin';
import { PageLoader } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

export function AdminLogin() {
  const { login } = useAuth();
  const toast = useToast();
  // Throws on failure so the form can shake; the toast shows the server's message.
  const submit = async (form) => {
    try {
      const { data } = await api.post('/auth/admin/login', form);
      login('admin', data.token, data.admin);
    } catch (er) { toast.error(er); throw er; }
  };
  return <PanelLogin onSubmit={submit} />;
}

/** Navigation is filtered by the admin's effective permissions (sub-admins never see revenue items). */
export function AdminShell() {
  const { admin, ready, logout, isMaster } = useAuth();
  const navigate = useNavigate();
  const nav = useAdminNav();
  if (!ready.admin) return <PageLoader />;
  if (!admin) return <Navigate to="/admin/login" replace />;
  return <PanelLayout nav={nav} account={admin} roleLabel={isMaster ? 'Admin' : 'Sub-admin'} homeTo="/admin" notificationsTo="/admin/notifications" passwordTo="/admin/account" onAppView={() => switchAdminMode('app')} onLogout={() => { logout('admin'); navigate('/admin/login'); }} />;
}

/** Route-level permission guard */
export function RequirePerm({ perm, master, children }) {
  const { can, isMaster } = useAuth();
  if ((master && !isMaster) || (perm && !can(perm))) {
    return <div className="card card-pad text-center"><h2 className="text-lg font-bold">Access restricted</h2><p className="mt-1 text-sm text-muted">{master || ['finance', 'payouts', 'commission', 'revenue_reports'].includes(perm) ? 'This area is limited to the master admin.' : 'You don’t have permission to view this page.'}</p></div>;
  }
  return children;
}
