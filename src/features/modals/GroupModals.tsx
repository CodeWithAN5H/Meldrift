import { useState } from 'react';
import { Users } from 'lucide-react';
import { useWorkspace } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useUi } from '@/state/ui';
import { Button, Field, Modal } from '@/components/ui';
import './modals.css';

export function CreateGroupModal({ onClose }: { onClose: () => void }) {
  const createGroup = useWorkspace((state) => state.createGroup);
  const navigate = useUi((state) => state.navigate);
  const pushToast = useUi((state) => state.pushToast);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    const group = await createGroup(name);
    setBusy(false);
    if (group) {
      pushToast(`Group “${group.name}” created`, 'success');
      onClose();
      navigate({ kind: 'messages', groupId: group.id });
    }
  };

  return (
    <Modal
      title="Create a group"
      subtitle="A private, invitation-only conversation with persistent messages and voice."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !name.trim()} onClick={() => void submit()}>
            {busy ? 'Creating…' : 'Create group'}
          </Button>
        </>
      }
    >
      <Field label="Group name" htmlFor="group-name">
        <input
          id="group-name"
          className="md-input"
          value={name}
          maxLength={60}
          autoFocus
          placeholder="Saturday Crew"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submit();
          }}
        />
      </Field>
      <div className="md-note">
        <strong>Invite only.</strong> Groups have no public code and no discovery. You create
        single-use invitations for the people you want to join. Messages stay on the server.
      </div>
    </Modal>
  );
}

export function JoinGroupModal({ onClose }: { onClose: () => void }) {
  const joinGroup = useWorkspace((state) => state.joinGroup);
  const status = useNetwork((state) => state.status);
  const navigate = useUi((state) => state.navigate);
  const pushToast = useUi((state) => state.pushToast);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const online = status === 'online';

  const submit = async () => {
    if (!online || busy || !token.trim()) return;
    setBusy(true);
    const group = await joinGroup(token);
    setBusy(false);
    if (group) {
      pushToast(`Joined “${group.name}”`, 'success');
      onClose();
      navigate({ kind: 'messages', groupId: group.id });
    }
  };

  return (
    <Modal
      title="Join a group"
      subtitle="Paste the invitation the owner sent you."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!online || busy || !token.trim()}
            onClick={() => void submit()}
          >
            {busy ? 'Joining…' : 'Join group'}
          </Button>
        </>
      }
    >
      <Field
        label="Invitation"
        htmlFor="group-invite"
        hint="The owner creates one of these for you. Each invitation works once and expires after seven days."
      >
        <textarea
          id="group-invite"
          className="md-input md-input--area"
          value={token}
          rows={3}
          autoFocus
          spellCheck={false}
          placeholder="Paste an invitation token"
          onChange={(event) => setToken(event.target.value)}
        />
      </Field>
      {!online ? (
        <div className="md-note">
          <strong>Sign in first.</strong> A group lives on the server its owner created it on.
        </div>
      ) : (
        <div className="md-note">
          <Users size={14} /> You become a member until you leave. Groups are capped by this
          server&apos;s voice limit, so everybody can join the same call.
        </div>
      )}
    </Modal>
  );
}

export function DeleteGroupModal({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const group = useWorkspace((state) => state.groups.find((item) => item.id === groupId));
  const deleteGroup = useWorkspace((state) => state.deleteGroup);
  const navigate = useUi((state) => state.navigate);
  const pushToast = useUi((state) => state.pushToast);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy || !group) return;
    setBusy(true);
    const removed = await deleteGroup(group.id);
    setBusy(false);
    if (removed) {
      pushToast(`Group “${group.name}” deleted`, 'success');
      onClose();
      navigate({ kind: 'messages' });
    }
  };

  return (
    <Modal
      title="Delete this group?"
      subtitle={group ? `“${group.name}” and its messages will be removed for everyone.` : ''}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={busy || !group} onClick={() => void submit()}>
            {busy ? 'Deleting…' : 'Delete group'}
          </Button>
        </>
      }
    >
      <div className="md-note">
        This cannot be undone. Members are disconnected from Group Voice and any live stream ends
        with the group.
      </div>
    </Modal>
  );
}
