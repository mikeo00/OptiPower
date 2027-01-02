import { useEffect, useState } from 'react';
import { Badge, Button, Card, ConfirmDialog, DataTable, Select, Tabs, TextInput } from '../components/ui/index.jsx';
import { Icon } from '../components/Icon.jsx';
import { apiRequest } from '../lib/api.js';
import { roleDescriptions, roleLabels } from '../lib/navigation.js';

const defaultSettings = { displayName: '', timeZone: 'Asia/Beirut', density: 'comfortable', weeklyDigest: true, alertEmails: true, productUpdates: false };
const settingsTabs = [{ value: 'profile', label: 'Profile' }, { value: 'preferences', label: 'Preferences' }, { value: 'notifications', label: 'Notifications' }, { value: 'organizations', label: 'Organizations & members' }];
const timeZones = ['Asia/Beirut', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'UTC'];

export function SettingsPage({ session, onSessionChanged, onNotify }) {
  const [tab, setTab] = useState('profile');
  const [settings, setSettings] = useState(() => {
    try { return { ...defaultSettings, ...JSON.parse(localStorage.getItem('optipower-preferences') || '{}') }; }
    catch { return { ...defaultSettings }; }
  });
  const [saved, setSaved] = useState(true);
  const [confirmReset, setConfirmReset] = useState(false);

  function update(name, value) {
    setSaved(false);
    setSettings((current) => ({ ...current, [name]: value }));
  }

  function save() {
    localStorage.setItem('optipower-preferences', JSON.stringify(settings));
    window.dispatchEvent(new CustomEvent('optipower-preferences-updated', { detail: settings }));
    setSaved(true);
    onNotify('Your workspace preferences were saved.');
  }

  function reset() {
    const defaults = { ...defaultSettings };
    setSettings(defaults);
    localStorage.setItem('optipower-preferences', JSON.stringify(defaults));
    window.dispatchEvent(new CustomEvent('optipower-preferences-updated', { detail: defaults }));
    setSaved(true);
    setConfirmReset(false);
    onNotify('Preferences restored to their defaults.');
  }

  return <div className="settings-page">
    <div className="settings-heading"><div><Badge tone="muted">WORKSPACE</Badge><h1>Settings</h1><p>Adjust how this workspace looks and how you receive updates.</p></div><Badge tone={saved ? 'green' : 'amber'} dot>{saved ? 'All changes saved' : 'Unsaved changes'}</Badge></div>
    <Card className="settings-card"><Tabs tabs={settingsTabs} value={tab} onChange={setTab} label="Settings sections" />
      <div className="settings-panels">
        <div className="settings-panel" role="tabpanel" id="panel-profile" aria-labelledby="tab-profile" hidden={tab !== 'profile'}><section className="settings-section"><div className="settings-section-title"><div><h2>Profile details</h2><p>Choose how your name appears in this workspace.</p></div><span className="settings-section-icon"><Icon name="overview" size={17}/></span></div><div className="settings-fields"><TextInput label="Display name" placeholder={session.user.fullName} value={settings.displayName} maxLength={70} onChange={(event) => update('displayName', event.target.value)} /><Select label="Time zone" value={settings.timeZone} onChange={(event) => update('timeZone', event.target.value)} options={timeZones.map((zone) => ({ value: zone, label: zone.replace('_', ' ') }))} /></div></section></div>
        <div className="settings-panel" role="tabpanel" id="panel-preferences" aria-labelledby="tab-preferences" hidden={tab !== 'preferences'}><section className="settings-section"><div className="settings-section-title"><div><h2>Workspace preferences</h2><p>Set the layout density used throughout your workspace.</p></div><span className="settings-section-icon"><Icon name="settings" size={17}/></span></div><Select label="Interface density" value={settings.density} onChange={(event) => update('density', event.target.value)} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} /><div className="preference-preview"><span className={`preference-preview-card density-${settings.density}`}><i/><i/><i/></span><span><strong>{settings.density === 'comfortable' ? 'Comfortable spacing' : 'Compact spacing'}</strong><small>Applies to workspace navigation and cards.</small></span></div></section></div>
        <div className="settings-panel" role="tabpanel" id="panel-notifications" aria-labelledby="tab-notifications" hidden={tab !== 'notifications'}><section className="settings-section"><div className="settings-section-title"><div><h2>Notification preferences</h2><p>Saved in this browser preview. Email delivery will be configured with notifications.</p></div><span className="settings-section-icon"><Icon name="notifications" size={17}/></span></div><div className="toggle-list"><PreferenceToggle title="Operational alerts" description="Urgent energy and equipment alerts." checked={settings.alertEmails} onChange={(value) => update('alertEmails', value)} /><PreferenceToggle title="Weekly workspace summary" description="A weekly summary of activity and insights." checked={settings.weeklyDigest} onChange={(value) => update('weeklyDigest', value)} /><PreferenceToggle title="Product updates" description="News about new OptiPower features." checked={settings.productUpdates} onChange={(value) => update('productUpdates', value)} /></div></section></div>
        <div className="settings-panel" role="tabpanel" id="panel-organizations" aria-labelledby="tab-organizations" hidden={tab !== 'organizations'}><OrganizationSettings session={session} onSessionChanged={onSessionChanged} onNotify={onNotify}/></div>
      </div>
      <div className="settings-actions"><Button variant="plain" onClick={() => setConfirmReset(true)}>Restore defaults</Button><Button variant="primary" onClick={save} disabled={saved}>Save changes</Button></div>
    </Card>
    <ConfirmDialog open={confirmReset} title="Restore default preferences?" description="Your profile and interface preferences will be replaced with the workspace defaults." confirmLabel="Restore defaults" onClose={() => setConfirmReset(false)} onConfirm={reset} />
  </div>;
}

function OrganizationSettings({ session, onSessionChanged, onNotify }) {
  const organization = session.organizations.find((item) => item.id === session.activeOrganizationId);
  const isOwner = organization?.role === 'OWNER';
  const canCreateWorkers = organization?.role === 'OWNER' || organization?.role === 'MANAGER';
  const [organizationName, setOrganizationName] = useState(organization?.name ?? '');
  const [newOrganizationName, setNewOrganizationName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('MANAGER');
  const [members, setMembers] = useState([]);
  const [facilities, setFacilities] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [inviteLink, setInviteLink] = useState('');
  const [memberToRemove, setMemberToRemove] = useState(null);
  const [error, setError] = useState('');
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [creatingOrganization, setCreatingOrganization] = useState(false);
  const [creatingWorker, setCreatingWorker] = useState(false);
  const [workerForm, setWorkerForm] = useState({
    fullName: '',
    email: '',
    password: '',
    role: 'TECHNICIAN',
    facilityIds: [],
  });

  useEffect(() => {
    setOrganizationName(organization?.name ?? '');
    if (!organization || !canCreateWorkers) return undefined;
    let canceled = false;
    setLoadingMembers(true);
    Promise.all([
      apiRequest(`/organizations/${organization.id}/members`),
      apiRequest(`/organizations/${organization.id}/facilities`),
      isOwner ? apiRequest(`/organizations/${organization.id}/invitations`) : Promise.resolve({ invitations: [] }),
    ]).then(([memberResult, facilityResult, invitationResult]) => {
      if (!canceled) {
        setMembers(memberResult.members ?? []);
        setFacilities(facilityResult.facilities ?? []);
        setInvitations(invitationResult.invitations ?? []);
      }
    }).catch((cause) => { if (!canceled) setError(cause.message); })
      .finally(() => { if (!canceled) setLoadingMembers(false); });
    return () => { canceled = true; };
  }, [organization?.id, organization?.name, isOwner, canCreateWorkers]);

  async function saveOrganizationName(event) {
    event.preventDefault();
    setSavingName(true);
    setError('');
    try {
      await apiRequest(`/organizations/${organization.id}`, { method: 'PATCH', body: { name: organizationName } });
      await onSessionChanged();
      onNotify('Organization name updated.');
    } catch (cause) { setError(cause.message); }
    finally { setSavingName(false); }
  }

  async function createOrganization(event) {
    event.preventDefault();
    setCreatingOrganization(true);
    setError('');
    try {
      await apiRequest('/organizations', { method: 'POST', body: { name: newOrganizationName } });
      await onSessionChanged();
      setNewOrganizationName('');
      onNotify('Organization created and selected.');
    } catch (cause) { setError(cause.message); }
    finally { setCreatingOrganization(false); }
  }

  async function invite(event) {
    event.preventDefault();
    setError('');
    try {
      const result = await apiRequest(`/organizations/${organization.id}/invitations`, { method: 'POST', body: { email: inviteEmail, role: inviteRole } });
      setInvitations((current) => [result.invitation, ...current]);
      setInviteLink(result.acceptUrl);
      setInviteEmail('');
      onNotify('Invitation created. Share the link with the invited person.');
    } catch (cause) { setError(cause.message); }
  }

  async function changeMemberRole(member, role) {
    setError('');
    try {
      await apiRequest(`/organizations/${organization.id}/members/${member.user.id}`, { method: 'PATCH', body: { role } });
      setMembers((current) => current.map((item) => item.id === member.id ? { ...item, role } : item));
      onNotify(`Role updated for ${member.user.fullName}.`);
    } catch (cause) { setError(cause.message); }
  }

  async function removeMember() {
    if (!memberToRemove) return;
    try {
      await apiRequest(`/organizations/${organization.id}/members/${memberToRemove.user.id}`, { method: 'DELETE' });
      setMembers((current) => current.filter((member) => member.id !== memberToRemove.id));
      onNotify(`${memberToRemove.user.fullName} was removed from the organization.`);
    } catch (cause) { setError(cause.message); }
    finally { setMemberToRemove(null); }
  }

  async function createWorker(event) {
    event.preventDefault();
    setCreatingWorker(true);
    setError('');
    try {
      const result = await apiRequest(`/organizations/${organization.id}/workers`, {
        method: 'POST',
        body: workerForm,
      });
      setMembers((current) => [...current, result.worker]);
      setWorkerForm({ fullName: '', email: '', password: '', role: 'TECHNICIAN', facilityIds: [] });
      onNotify(result.worker.existingAccount
        ? `${result.worker.user.fullName} belongs to another organization and was added to this one too. They keep the password they already use.`
        : `Worker account created for ${result.worker.user.fullName}.`);
    } catch (cause) { setError(cause.message); }
    finally { setCreatingWorker(false); }
  }

  function toggleWorkerFacility(facilityId) {
    setWorkerForm((current) => ({
      ...current,
      facilityIds: current.facilityIds.includes(facilityId)
        ? current.facilityIds.filter((id) => id !== facilityId)
        : [...current.facilityIds, facilityId],
    }));
  }

  async function copyInviteLink() {
    try { await globalThis.navigator.clipboard.writeText(inviteLink); onNotify('Invitation link copied.'); }
    catch { setError('Clipboard access is unavailable. Select and copy the invitation link.'); }
  }

  const memberColumns = [
    { key: 'person', label: 'Member', render: (member) => <span className="member-person"><strong>{member.user.fullName}</strong><small>{member.user.email}</small></span> },
    { key: 'role', label: 'Role', render: (member) => <Select aria-label={`Role for ${member.user.fullName}`} className="member-role-select" value={member.role} disabled={member.user.id === session.user.id} onChange={(event) => changeMemberRole(member, event.target.value)} options={['OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT'].map((role) => ({ value: role, label: role.charAt(0) + role.slice(1).toLowerCase() }))} /> },
    { key: 'action', label: '', render: (member) => member.user.id === session.user.id ? <Badge>You</Badge> : <Button size="sm" variant="plain" onClick={() => setMemberToRemove(member)}>Remove</Button> },
  ];
  const invitationColumns = [
    { key: 'email', label: 'Invited email' },
    { key: 'role', label: 'Role', render: (invitation) => invitation.role.charAt(0) + invitation.role.slice(1).toLowerCase() },
    { key: 'status', label: 'Status', render: (invitation) => <Badge tone={invitation.acceptedAt ? 'green' : invitation.revokedAt ? 'neutral' : 'amber'}>{invitation.acceptedAt ? 'Accepted' : invitation.revokedAt ? 'Revoked' : 'Pending'}</Badge> },
  ];
  const roleOptions = ['OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT'].map((role) => ({ value: role, label: role.charAt(0) + role.slice(1).toLowerCase() }));

  const workerRoleOptions = (isOwner
    ? ['MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT']
    : ['ANALYST', 'TECHNICIAN']
  ).map((role) => ({ value: role, label: role.charAt(0) + role.slice(1).toLowerCase() }));

  return <section className="settings-section organization-settings">
    <div className="settings-section-title"><div><h2>Organizations and members</h2><p>Manage your organizations, worker accounts, and facility access.</p></div><span className="settings-section-icon"><Icon name="facilities" size={17}/></span></div>
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="organization-current"><div><span className="field-label">ACTIVE ORGANIZATION</span><strong>{organization?.name ?? 'No active organization'}</strong><small style={{ display: 'block', color: 'var(--muted)' }}>{organization?.kind ?? 'CONSUMER'} · {(organization?.category ?? 'GENERAL').replace(/_/g, ' ')}</small></div><Badge>{organization?.role ?? 'No role'}</Badge></div>
    {isOwner && <form className="organization-name-form" onSubmit={saveOrganizationName}><TextInput label="Organization name" minLength={2} maxLength={100} required value={organizationName} onChange={(event) => setOrganizationName(event.target.value)}/><Button type="submit" variant="secondary" disabled={savingName || organizationName === organization?.name}>{savingName ? 'Saving…' : 'Save name'}</Button></form>}
    <form className="create-organization-form" onSubmit={createOrganization}><TextInput label="Create another organization" placeholder="Organization name" minLength={2} maxLength={100} required value={newOrganizationName} onChange={(event) => setNewOrganizationName(event.target.value)}/><Button type="submit" variant="primary" disabled={creatingOrganization}>{creatingOrganization ? 'Creating…' : 'Create organization'}</Button><p>Creating it switches your current session to the new organization.</p></form>
    <details className="role-guide"><summary>What can each role do?</summary><dl>{Object.entries(roleDescriptions).map(([key, text]) => <div key={key}><dt>{roleLabels[key]}</dt><dd>{text}</dd></div>)}</dl></details>
    {canCreateWorkers && <>
      <form className="invite-form" onSubmit={createWorker} style={{ marginTop: 18 }}>
        <div><h3>Create worker account</h3><p>{isOwner ? 'Owners can create Managers, Analysts, Technicians, and Support accounts and assign them to facilities.' : 'Managers can create Analyst and Technician accounts for facilities in this organization.'}</p></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          <TextInput label="Worker full name" required minLength={2} value={workerForm.fullName} onChange={(e) => setWorkerForm({ ...workerForm, fullName: e.target.value })} />
          <TextInput label="Worker email" type="email" required value={workerForm.email} onChange={(e) => setWorkerForm({ ...workerForm, email: e.target.value })} />
          <TextInput label="Initial password (12+ chars)" type="password" required minLength={12} value={workerForm.password} onChange={(e) => setWorkerForm({ ...workerForm, password: e.target.value })} />
          <Select label="Role" value={workerForm.role} onChange={(e) => setWorkerForm({ ...workerForm, role: e.target.value })} options={workerRoleOptions} />
        </div>
        <p className="widget-kpi-sub">{roleDescriptions[workerForm.role.toLowerCase()]}</p>
        {facilities.length > 0 && ['MANAGER', 'TECHNICIAN'].includes(workerForm.role) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, margin: '8px 0' }}>
            <span className="field-label" style={{ width: '100%' }}>Assign to facilities:</span>
            {facilities.map((fac) => (
              <label key={fac.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <input type="checkbox" checked={workerForm.facilityIds.includes(fac.id)} onChange={() => toggleWorkerFacility(fac.id)} />
                {fac.name}
              </label>
            ))}
          </div>
        )}
        <Button type="submit" variant="primary" disabled={creatingWorker}>{creatingWorker ? 'Creating account…' : 'Create worker account'}</Button>
      </form>
      <div className="members-section-heading"><div><h3>Team members</h3><p>Active members in this organization.</p></div><Badge>{members.length} members</Badge></div>
      {loadingMembers ? <div className="members-loading"><span className="skeleton"/><span className="skeleton"/><span className="skeleton"/></div> : <DataTable columns={isOwner ? memberColumns : memberColumns.slice(0, 1)} rows={members} emptyTitle="No members yet" emptyDescription="Create a worker account above to add teammates."/>}
    </>}
    {isOwner && <>
      <form className="invite-form" onSubmit={invite}><div><h3>Or invite via link</h3><p>Create a secure link and send it to someone who already has or wants to register their own account.</p></div><div className="invite-fields"><TextInput label="Work email" type="email" autoComplete="email" required value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)}/><Select label="Organization role" value={inviteRole} onChange={(event) => setInviteRole(event.target.value)} options={roleOptions}/><Button type="submit" variant="secondary">Create invitation</Button></div>{inviteLink && <div className="invite-link-field"><TextInput label="Invitation link" readOnly value={inviteLink}/><Button type="button" variant="secondary" onClick={copyInviteLink}>Copy link</Button></div>}</form>
      <div className="members-section-heading"><div><h3>Invitations</h3><p>Invitations expire after seven days.</p></div></div>
      <DataTable columns={invitationColumns} rows={invitations} emptyTitle="No invitations yet" emptyDescription="Invitations you create will appear here."/>
    </>}
    <ConfirmDialog open={Boolean(memberToRemove)} title="Remove this member?" description={memberToRemove ? `${memberToRemove.user.fullName} will lose access to ${organization?.name}.` : ''} confirmLabel="Remove member" onClose={() => setMemberToRemove(null)} onConfirm={removeMember}/>
  </section>;
}

function PreferenceToggle({ title, description, checked, onChange }) {
  return <label className="preference-toggle"><span><strong>{title}</strong><small>{description}</small></span><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><i aria-hidden="true" /></label>;
}
