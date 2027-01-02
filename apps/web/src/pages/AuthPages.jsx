import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { Icon } from '../components/Icon.jsx';
import { LanguageButton } from '../components/LanguageButton.jsx';
import { LogoMark } from '../components/LogoMark.jsx';
import { Badge, Button, Select, TextInput } from '../components/ui/index.jsx';
import { ApiError, apiRequest } from '../lib/api.js';

function getNextPath(search) {
  const next = new globalThis.URLSearchParams(search).get('next');
  return next?.startsWith('/') && !next.startsWith('//') ? next : '/overview';
}

function AuthFrame({ eyebrow, title, description, children, footer }) {
  return <main className="auth-page"><div className="auth-decoration" aria-hidden="true"><i/><i/><i/></div><section className="auth-card"><Link className="brand auth-brand" to="/"><LogoMark/><span>OptiPower</span></Link><LanguageButton/><div className="auth-heading"><Badge tone="green" dot>{eyebrow}</Badge><h1>{title}</h1><p>{description}</p></div>{children}<div className="auth-footer">{footer}</div><p className="auth-security"><Icon name="checkCircle" size={14}/> Secure account access</p></section><p className="auth-copyright">OPTIPOWER <span>·</span> ENERGY MANAGEMENT PLATFORM</p></main>;
}

function FormError({ message }) {
  return message ? <div className="form-error" role="alert"><Icon name="info" size={16}/><span>{message}</span></div> : null;
}

export function LoginPage() {
  const { signIn, session } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const next = getNextPath(location.search);
  if (session) return <Navigate to={next} replace/>;

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try { await signIn({ email, password }); navigate(next, { replace: true }); }
    catch (cause) { setError(cause instanceof ApiError ? cause.message : 'Unable to sign in. Try again.'); }
    finally { setSubmitting(false); }
  }

  return <AuthFrame eyebrow="WELCOME BACK" title="Sign in to OptiPower" description="Use your account details to open your energy workspace." footer={<>New to OptiPower? <Link to="/register">Create an account</Link></>}>
    <form className="auth-form" onSubmit={submit}>
      <FormError message={error}/>
      <TextInput label="Work email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
      <TextInput label="Password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
      <div className="auth-inline-link"><Link to="/forgot-password">Forgot password?</Link></div>
      <Button type="submit" variant="primary" className="auth-submit" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'} {!submitting && <Icon name="arrow" size={16}/>}</Button>
    </form>
  </AuthFrame>;
}

export function RegisterPage() {
  const { register, session } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const invitationToken = searchParams.get('invitation') || undefined;
  const [fullName, setFullName] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [organizationKind, setOrganizationKind] = useState('CONSUMER');
  const [organizationCategory, setOrganizationCategory] = useState('HOSPITAL');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  if (session) return <Navigate to="/overview" replace/>;

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await register({
        fullName,
        email,
        password,
        organizationName: organizationName || undefined,
        organizationKind: invitationToken ? undefined : organizationKind,
        organizationCategory: invitationToken ? undefined : (organizationKind === 'PROVIDER' ? 'UTILITY_PROVIDER' : organizationCategory),
        invitationToken,
      });
      navigate(getNextPath(location.search), { replace: true });
    } catch (cause) { setError(cause instanceof ApiError ? cause.message : 'Unable to create the account. Try again.'); }
    finally { setSubmitting(false); }
  }

  return <AuthFrame eyebrow={invitationToken ? 'ACCEPT YOUR INVITATION' : 'GET STARTED'} title="Create your account" description={invitationToken ? 'Create an account with the email address invited to your organization.' : 'Set up your account and create your first organization.'} footer={<>Already have an account? <Link to={`/login${invitationToken ? `?next=${encodeURIComponent(`/accept-invitation?token=${invitationToken}`)}` : ''}`}>Sign in</Link></>}>
    <form className="auth-form" onSubmit={submit}>
      <FormError message={error}/>
      <TextInput label="Full name" autoComplete="name" minLength={2} maxLength={80} required value={fullName} onChange={(event) => setFullName(event.target.value)} />
      <TextInput label="Work email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
      {!invitationToken && (
        <>
          <TextInput label="Organization name" autoComplete="organization" minLength={2} maxLength={100} required value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} />
          <Select
            label="Organization type"
            value={organizationKind}
            onChange={(event) => setOrganizationKind(event.target.value)}
            options={[
              { value: 'CONSUMER', label: 'Consumer Organization (Hospital, Hotel, Building, Factory)' },
              { value: 'PROVIDER', label: 'Electricity Provider Company (Utility / Grid Operator)' },
            ]}
          />
          {organizationKind === 'CONSUMER' && (
            <Select
              label="Organization category"
              value={organizationCategory}
              onChange={(event) => setOrganizationCategory(event.target.value)}
              options={[
                { value: 'HOSPITAL', label: 'Hospital / Healthcare' },
                { value: 'HOTEL', label: 'Hotel / Hospitality' },
                { value: 'CIVILIAN_BUILDING', label: 'Civilian / Residential Building' },
                { value: 'COMMERCIAL_CENTER', label: 'Commercial Center / Mall' },
                { value: 'FACTORY', label: 'Factory / Manufacturing' },
                { value: 'INDUSTRIAL', label: 'Industrial Facility' },
              ]}
            />
          )}
        </>
      )}
      <TextInput label="Password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} />
      <p className="password-hint">Use at least 12 characters.</p>
      <Button type="submit" variant="primary" className="auth-submit" disabled={submitting}>{submitting ? 'Creating account…' : 'Create account'} {!submitting && <Icon name="arrow" size={16}/>}</Button>
    </form>
  </AuthFrame>;
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [resetUrl, setResetUrl] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const result = await apiRequest('/auth/password-reset/request', { method: 'POST', body: { email } }, false);
      setResetUrl(result.resetToken ? `/reset-password?token=${encodeURIComponent(result.resetToken)}` : '');
      setSubmitted(true);
    } catch (cause) { setError(cause instanceof ApiError ? cause.message : 'Unable to request a reset link. Try again.'); }
    finally { setSubmitting(false); }
  }

  return <AuthFrame eyebrow="ACCOUNT RECOVERY" title="Reset your password" description="Enter your work email. If an account exists, reset instructions will be prepared." footer={<Link to="/login">Back to sign in</Link>}>
    {submitted ? <div className="auth-success"><span className="success-icon"><Icon name="checkCircle" size={21}/></span><strong>Check your email</strong><p>If an account exists for that address, password reset instructions are ready.</p>{resetUrl && <Link className="auth-dev-link" to={resetUrl}>Continue to password reset</Link>}</div> : <form className="auth-form" onSubmit={submit}><FormError message={error}/><TextInput label="Work email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)}/><Button type="submit" variant="primary" className="auth-submit" disabled={submitting}>{submitting ? 'Preparing link…' : 'Continue'} {!submitting && <Icon name="arrow" size={16}/>}</Button></form>}
  </AuthFrame>;
}

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try { await apiRequest('/auth/password-reset/complete', { method: 'POST', body: { token, password } }, false); navigate('/login?passwordReset=1', { replace: true }); }
    catch (cause) { setError(cause instanceof ApiError ? cause.message : 'Unable to reset the password. Request a new link and try again.'); }
    finally { setSubmitting(false); }
  }

  return <AuthFrame eyebrow="ACCOUNT RECOVERY" title="Choose a new password" description="Create a new password with at least 12 characters." footer={<Link to="/login">Back to sign in</Link>}>
    {!token ? <div className="form-error" role="alert">This reset link is incomplete. <Link to="/forgot-password">Request a new link.</Link></div> : <form className="auth-form" onSubmit={submit}><FormError message={error}/><TextInput label="New password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)}/><Button type="submit" variant="primary" className="auth-submit" disabled={submitting}>{submitting ? 'Saving password…' : 'Save new password'} {!submitting && <Icon name="arrow" size={16}/>}</Button></form>}
  </AuthFrame>;
}

export function AcceptInvitationPage() {
  const { session, acceptInvitation } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  if (!token) return <AuthFrame eyebrow="INVITATION" title="Invitation link incomplete" description="Ask the organization owner for a new invitation link." footer={<Link to="/login">Back to sign in</Link>}><div className="form-error" role="alert">No invitation token was provided.</div></AuthFrame>;
  if (!session) return <AuthFrame eyebrow="INVITATION" title="You’re invited" description="Sign in with the invited email address, or create an account to join this organization." footer={<>Have an account? <Link to={`/login?next=${encodeURIComponent(`/accept-invitation?token=${token}`)}`}>Sign in</Link></>}><div className="auth-invite-actions"><Link to={`/register?invitation=${encodeURIComponent(token)}`}><Button variant="primary" className="auth-submit">Create account and join <Icon name="arrow" size={16}/></Button></Link></div></AuthFrame>;

  async function accept() {
    setError('');
    setSubmitting(true);
    try { await acceptInvitation(token); navigate('/overview', { replace: true }); }
    catch (cause) { setError(cause instanceof ApiError ? cause.message : 'Unable to accept this invitation.'); }
    finally { setSubmitting(false); }
  }

  return <AuthFrame eyebrow="INVITATION" title="Join an organization" description={`Signed in as ${session.user.email}. Accept this invitation to add the organization to your account.`} footer={<Link to="/overview">Return to workspace</Link>}><FormError message={error}/><div className="auth-invite-actions"><Button variant="primary" className="auth-submit" disabled={submitting} onClick={accept}>{submitting ? 'Joining…' : 'Accept invitation'} {!submitting && <Icon name="arrow" size={16}/>}</Button></div></AuthFrame>;
}
