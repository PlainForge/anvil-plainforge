import { useEffect, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Check, DoorOpen, LogOut, Monitor, Moon, Sun, X } from 'lucide-react';
import { callables, db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { useDocSnapshot } from '../hooks/useFirestore';
import { formatRelative } from '../lib/time';
import { isManagerRole } from '../lib/roles';
import ViewHeader from '../components/ViewHeader';
import Avatar from '../components/Avatar';
import RoleBadge from '../components/RoleBadge';
import Segmented from '../components/Segmented';
import Modal from '../components/Modal';
import { ProjectList } from './UserView';

function LeaveRequests() {
  const { pendingLeaveRequests } = useData();
  const lookup = useUserLookup();
  const { profile } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(null);

  const resolve = async (uid, approve) => {
    setBusy(uid);
    try {
      await callables.resolveLeaveRequest({ uid, approve });
      toast.success(approve ? 'Request approved. The member was removed.' : 'Request denied');
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card-section">
      <h3>Leave requests</h3>
      {pendingLeaveRequests.length === 0 ? (
        <p className="muted">No pending requests.</p>
      ) : (
        <div className="request-list">
          {pendingLeaveRequests.map((r) => {
            const u = lookup(r.uid);
            return (
              <div key={r.id} className="request-row">
                <Avatar user={u} size={36} />
                <div className="grow">
                  <strong>{u.displayName}</strong>
                  <div className="muted small">Requested {formatRelative(r.createdAt)}</div>
                  {r.reason && <p className="request-reason">“{r.reason}”</p>}
                </div>
                {r.uid === profile.id ? (
                  <span className="muted small">Needs another owner</span>
                ) : (
                  <div className="row-actions">
                    <button className="btn btn-ghost sm" onClick={() => resolve(r.uid, false)} disabled={busy === r.uid}>
                      <X size={14} /> Deny
                    </button>
                    <button className="btn btn-danger sm" onClick={() => resolve(r.uid, true)} disabled={busy === r.uid}>
                      <Check size={14} /> Approve
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default function SettingsView() {
  const { profile, signOut } = useAuth();
  const { projects, myProjects, isOwner, canAccessProject } = useData();
  const { preference, setPreference } = useTheme();
  const toast = useToast();
  const [name, setName] = useState(profile.displayName);
  const [saving, setSaving] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const { data: leaveRequest } = useDocSnapshot(() => doc(db, 'leaveRequests', profile.id), [profile.id]);

  useEffect(() => setName(profile.displayName), [profile.displayName]);

  const saveName = async (e) => {
    e.preventDefault();
    const value = name.trim();
    if (!value || value === profile.displayName) return;
    setSaving(true);
    try {
      await updateDoc(doc(db, 'users', profile.id), { displayName: value.slice(0, 40) });
      toast.success('Display name updated');
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  const requestLeave = async () => {
    setSaving(true);
    try {
      await setDoc(doc(db, 'leaveRequests', profile.id), { uid: profile.id, status: 'pending', reason: reason.trim().slice(0, 1000), createdAt: serverTimestamp() });
      toast.success('Request sent to the owners');
      setLeaveOpen(false);
      setReason('');
      setAck(false);
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  const cancelLeave = async () => {
    try {
      await deleteDoc(doc(db, 'leaveRequests', profile.id));
      toast.success(leaveRequest?.status === 'denied' ? 'Dismissed' : 'Request cancelled');
    } catch (err) {
      toast.error(err);
    }
  };

  const shownProjects = isManagerRole(profile.role) ? projects : myProjects;

  return (
    <div className="view">
      <ViewHeader title="Settings" />
      <div className="scroll-area">
        <div className="page">
          <section className="profile-hero">
            <Avatar user={{ ...profile, isOnline: true }} size={72} status />
            <div>
              <h2>{profile.displayName}</h2>
              <div className="profile-meta">
                <RoleBadge role={profile.role} />
                {profile.githubLogin && <span className="muted">@{profile.githubLogin}</span>}
              </div>
            </div>
          </section>

          <section className="card-section">
            <h3>Display name</h3>
            <form className="inline-form" onSubmit={saveName}>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Your name" />
              <button className="btn btn-primary" disabled={saving || !name.trim() || name.trim() === profile.displayName}>
                Save
              </button>
            </form>
            <p className="muted small mt-sm">This is how other members see you across the app.</p>
          </section>

          <section className="card-section">
            <h3>Appearance</h3>
            <Segmented
              value={preference}
              onChange={setPreference}
              options={[
                { value: 'light', label: 'Light', icon: Sun },
                { value: 'dark', label: 'Dark', icon: Moon },
                { value: 'system', label: 'Device', icon: Monitor },
              ]}
            />
          </section>

          <section className="card-section">
            <h3>Your projects</h3>
            {isManagerRole(profile.role) && <p className="muted small mb">As {profile.role === 'owner' ? 'an owner' : 'a co-owner'} you can open every project.</p>}
            <ProjectList projects={shownProjects} emptyText="You haven't been added to any projects yet." canOpen={canAccessProject} />
          </section>

          {isOwner && <LeaveRequests />}

          <section className="card-section">
            <h3>Account</h3>
            <div className="manage-row">
              <div>
                <strong>Sign out</strong>
                <p className="muted small">Sign out of Anvil on this device.</p>
              </div>
              <button className="btn btn-soft" onClick={signOut}>
                <LogOut size={16} /> Sign out
              </button>
            </div>
            <div className="danger-zone">
              <div>
                <strong>Leave organization</strong>
                {leaveRequest?.status === 'pending' ? (
                  <p className="small warn-text">Your request is waiting for an owner's approval (sent {formatRelative(leaveRequest.createdAt)}).</p>
                ) : leaveRequest?.status === 'denied' ? (
                  <p className="small warn-text">An owner denied your last request.</p>
                ) : (
                  <p className="muted small">Request to leave. An owner has to approve it.</p>
                )}
              </div>
              {leaveRequest ? (
                <button className="btn btn-soft" onClick={cancelLeave}>
                  {leaveRequest.status === 'denied' ? 'Dismiss' : 'Cancel request'}
                </button>
              ) : (
                <button className="btn btn-danger-ghost" onClick={() => setLeaveOpen(true)}>
                  <DoorOpen size={16} /> Leave
                </button>
              )}
            </div>
          </section>
        </div>
      </div>

      <Modal
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        title="Leave the organization?"
        size="sm"
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setLeaveOpen(false)}>
              Cancel
            </button>
            <button className="btn btn-danger" onClick={requestLeave} disabled={!ack || saving}>
              {saving ? 'Sending…' : 'Send request'}
            </button>
          </>
        }
      >
        <div className="warning-box">
          <strong>Warning</strong>
          <p>Once an owner approves, you'll be signed out and lose access to every project, chat and discussion. Only an owner can restore your access.</p>
        </div>
        <label className="field mt">
          <span className="label">
            Reason <span className="optional">optional</span>
          </span>
          <textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
        </label>
        <label className="check-row mt">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
          <span>I understand that I will lose access once approved.</span>
        </label>
      </Modal>
    </div>
  );
}
