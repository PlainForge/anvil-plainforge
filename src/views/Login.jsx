import { motion } from 'motion/react';
import { CircleAlert, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { GITHUB_ORG } from '../firebase';
import { AnvilMark, GitHubIcon } from '../components/Icons';
import { Spinner } from '../components/EmptyState';

export default function Login() {
  const { signIn, busy, error } = useAuth();
  return (
    <div className="login">
      <div className="login-glow" aria-hidden="true" />
      <motion.div className="login-card" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}>
        <AnvilMark size={56} />
        <h1>Anvil Plainforge</h1>
        <p className="muted">Sign in to manage the organization's projects.</p>

        {error && (
          <motion.div className="login-error" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }}>
            <CircleAlert size={18} />
            <span>{error}</span>
          </motion.div>
        )}

        <button className="btn btn-github" onClick={signIn} disabled={busy}>
          {busy ? <Spinner size={18} /> : <GitHubIcon size={20} />}
          {busy ? 'Verifying membership…' : 'Continue with GitHub'}
        </button>

        <p className="login-note">
          <ShieldCheck size={14} />
          <span>
            Only members of the <strong>{GITHUB_ORG}</strong> GitHub organization can sign in.
          </span>
        </p>
      </motion.div>
    </div>
  );
}
