import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../lib/api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const result = await apiRequest('/auth/me');
      setSession(result);
      return result;
    } catch (error) {
      if (error.status === 401) {
        setSession(null);
        return null;
      }
      throw error;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload().catch(() => setSession(null)); }, [reload]);

  const signIn = useCallback(async (credentials) => {
    await apiRequest('/auth/login', { method: 'POST', body: credentials }, false);
    return reload();
  }, [reload]);

  const register = useCallback(async (details) => {
    await apiRequest('/auth/register', { method: 'POST', body: details }, false);
    return reload();
  }, [reload]);

  const signOut = useCallback(async () => {
    try { await apiRequest('/auth/logout', { method: 'POST' }, false); }
    finally { setSession(null); }
  }, []);

  const switchOrganization = useCallback(async (organizationId) => {
    await apiRequest(`/auth/organizations/${encodeURIComponent(organizationId)}/switch`, { method: 'POST', body: { organizationId } });
    return reload();
  }, [reload]);

  const acceptInvitation = useCallback(async (token) => {
    await apiRequest('/organizations/invitations/accept', { method: 'POST', body: { token } });
    return reload();
  }, [reload]);

  const value = useMemo(() => ({ session, loading, reload, signIn, register, signOut, switchOrganization, acceptInvitation }), [session, loading, reload, signIn, register, signOut, switchOrganization, acceptInvitation]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
