import { useState } from 'react';
import { Copy, Hash, Headphones, LogOut, Trash2 } from 'lucide-react';
import { useServer, useWorkspace } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useUi } from '@/state/ui';
import { Button, Field, Modal } from '@/components/ui';
import { copyText } from '@/lib/clipboard';
import type { ChannelKind } from '@/lib/model';
import './modals.css';

export function CreateServerModal({ onClose }: { onClose: () => void }) {
  const createServer = useWorkspace((state) => state.createServer);
  const navigate = useUi((state) => state.navigate);
  const pushToast = useUi((state) => state.pushToast);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    const server = await createServer(name);
    setBusy(false);
    if (server) {
      pushToast(`Server “${server.name}” created`, 'success');
      onClose();
      navigate({
        kind: 'server',
        serverId: server.id,
        channelId: server.channels.find((channel) => channel.kind === 'text')?.id,
      });
    }
  };

  return (
    <Modal
      title="Create a server"
      subtitle="A persistent home for a community, with text and voice channels."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !name.trim()} onClick={() => void submit()}>
            {busy ? 'Creating…' : 'Create server'}
          </Button>
        </>
      }
    >
      <Field label="Server name" htmlFor="server-name">
        <input
          id="server-name"
          className="md-input"
          value={name}
          maxLength={60}
          autoFocus
          placeholder="Night Shift"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submit();
          }}
        />
      </Field>
      <div className="md-note">
        <strong>Always online.</strong> The server is stored on your account, not on this PC.
        It starts with <code>#general</code> and <code>Lounge</code>.
      </div>
    </Modal>
  );
}

export function JoinServerModal({ onClose }: { onClose: () => void }) {
  const joinServer = useWorkspace((state) => state.joinServer);
  const status = useNetwork((state) => state.status);
  const navigate = useUi((state) => state.navigate);
  const pushToast = useUi((state) => state.pushToast);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const online = status === 'online';

  const submit = async () => {
    if (!online || busy || code.length !== 7) return;
    setBusy(true);
    const server = await joinServer(code);
    setBusy(false);
    if (server) {
      pushToast(`Joined “${server.name}”`, 'success');
      onClose();
      navigate({
        kind: 'server',
        serverId: server.id,
        channelId: server.channels.find((channel) => channel.kind === 'text')?.id,
      });
    }
  };

  return (
    <Modal
      title="Join a server"
      subtitle="Use the seven-character invite code from a member."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!online || busy || code.length !== 7}
            onClick={() => void submit()}
          >
            {busy ? 'Joining…' : 'Join server'}
          </Button>
        </>
      }
    >
      <Field label="Invite code" htmlFor="server-invite" hint="For example K7M2QX9.">
        <input
          id="server-invite"
          className="md-input"
          value={code}
          maxLength={7}
          autoFocus
          spellCheck={false}
          placeholder="K7M2QX9"
          onChange={(event) => setCode(event.target.value.toUpperCase().slice(0, 7))}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submit();
          }}
        />
      </Field>
      {!online ? <div className="md-note">Sign in to join an account-backed server.</div> : null}
    </Modal>
  );
}

export function CreateChannelModal({
  serverId,
  initialKind,
  onClose,
}: {
  serverId: string;
  initialKind: ChannelKind;
  onClose: () => void;
}) {
  const server = useServer(serverId);
  const createChannel = useWorkspace((state) => state.createChannel);
  const navigate = useUi((state) => state.navigate);
  const pushToast = useUi((state) => state.pushToast);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ChannelKind>(initialKind);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    const channel = await createChannel(serverId, { name, kind });
    setBusy(false);
    if (channel) {
      pushToast(`Channel “${channel.name}” created`, 'success');
      onClose();
      navigate({ kind: 'server', serverId, channelId: channel.id });
    }
  };

  return (
    <Modal
      title="Create a channel"
      subtitle={server ? `Add a channel to ${server.name}.` : 'Add a channel to this server.'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={busy || !name.trim()}
            onClick={() => void submit()}
          >
            {busy ? 'Creating…' : 'Create channel'}
          </Button>
        </>
      }
    >
      <Field label="Channel type">
        <div className="md-segment">
          <button
            type="button"
            className="md-segment__item"
            data-active={kind === 'text'}
            onClick={() => setKind('text')}
          >
            <Hash size={15} /> Text
          </button>
          <button
            type="button"
            className="md-segment__item"
            data-active={kind === 'voice'}
            onClick={() => setKind('voice')}
          >
            <Headphones size={15} /> Voice
          </button>
        </div>
      </Field>
      <Field label="Channel name" htmlFor="channel-name" hint="Letters, numbers, spaces, - or _.">
        <input
          id="channel-name"
          className="md-input"
          value={name}
          maxLength={48}
          autoFocus
          placeholder={kind === 'text' ? 'clips-and-screenshots' : 'Gaming desk'}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submit();
          }}
        />
      </Field>
    </Modal>
  );
}

export function DeleteServerModal({
  serverId,
  onClose,
}: {
  serverId: string;
  onClose: () => void;
}) {
  const server = useServer(serverId);
  const deleteServer = useWorkspace((state) => state.deleteServer);
  const navigate = useUi((state) => state.navigate);
  const pushToast = useUi((state) => state.pushToast);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    const deleted = await deleteServer(serverId);
    setBusy(false);
    if (deleted) {
      pushToast('Server deleted', 'success');
      onClose();
      navigate({ kind: 'servers' });
    }
  };

  return (
    <Modal
      title="Delete this server?"
      subtitle="This removes the server, its channels and every channel message for all members."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={busy} onClick={() => void submit()}>
            {busy ? 'Deleting…' : 'Delete server'}
          </Button>
        </>
      }
    >
      <div className="md-note">
        <strong>{server?.name ?? 'This server'} is permanent.</strong> Deleting cannot be undone.
        Members will be removed and the invite code will stop working.
      </div>
    </Modal>
  );
}

export function DeleteChannelModal({
  serverId,
  channelId,
  onClose,
}: {
  serverId: string;
  channelId: string;
  onClose: () => void;
}) {
  const server = useServer(serverId);
  const channel = server?.channels.find((item) => item.id === channelId);
  const deleteChannel = useWorkspace((state) => state.deleteChannel);
  const navigate = useUi((state) => state.navigate);
  const pushToast = useUi((state) => state.pushToast);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    const deleted = await deleteChannel(serverId, channelId);
    setBusy(false);
    if (deleted) {
      pushToast('Channel deleted', 'success');
      onClose();
      navigate({ kind: 'server', serverId });
    }
  };

  return (
    <Modal
      title={`Delete #${channel?.name ?? 'channel'}?`}
      subtitle="Its messages are removed with it. This cannot be undone."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={busy} onClick={() => void submit()}>
            {busy ? 'Deleting…' : 'Delete channel'}
          </Button>
        </>
      }
    >
      <div className="md-note">A server must keep at least one text channel.</div>
    </Modal>
  );
}

export function ServerSettingsModal({
  serverId,
  onClose,
}: {
  serverId: string;
  onClose: () => void;
}) {
  const server = useServer(serverId);
  const leaveServer = useWorkspace((state) => state.leaveServer);
  const openModal = useUi((state) => state.openModal);
  const navigate = useUi((state) => state.navigate);
  const pushToast = useUi((state) => state.pushToast);
  const [busy, setBusy] = useState(false);
  if (!server) return null;

  const leave = async () => {
    if (busy) return;
    setBusy(true);
    const left = await leaveServer(serverId);
    setBusy(false);
    if (left) {
      pushToast(`Left “${server.name}”`, 'success');
      onClose();
      navigate({ kind: 'servers' });
    }
  };

  return (
    <Modal
      title="Server settings"
      subtitle={`${server.name} · ${server.members.length} members`}
      onClose={onClose}
      footer={
        <Button onClick={onClose}>Done</Button>
      }
    >
      <Field label="Invite code">
        <div className="md-server-settings__invite">
          <code>{server.inviteCode}</code>
          <Button
            size="sm"
            icon={<Copy size={14} />}
            onClick={() => void copyText(server.inviteCode)}
          >
            Copy
          </Button>
        </div>
      </Field>

      <Field label="Channels">
        <div className="md-server-settings__channels">
          {server.channels.map((channel) => (
            <div key={channel.id} className="md-server-settings__row">
              {channel.kind === 'text' ? <Hash size={14} /> : <Headphones size={14} />}
              <span>{channel.name}</span>
              <span className="md-server-settings__kind">{channel.kind}</span>
              {server.isOwner ? (
                <button
                  type="button"
                  className="md-server-settings__delete"
                  aria-label={`Delete ${channel.name}`}
                  onClick={() => {
                    onClose();
                    openModal('delete-channel', { serverId, channelId: channel.id });
                  }}
                >
                  <Trash2 size={13} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </Field>

      {server.isOwner ? (
        <div className="md-server-settings__danger">
          <p>
            <strong>Owner controls.</strong> Deleting the server removes it for every member.
            Ownership transfer is not part of this release.
          </p>
          <Button
            variant="danger"
            size="sm"
            icon={<Trash2 size={14} />}
            onClick={() => {
              onClose();
              openModal('delete-server', { serverId });
            }}
          >
            Delete server
          </Button>
        </div>
      ) : (
        <div className="md-server-settings__danger">
          <p>
            <strong>Membership.</strong> You can leave this server at any time. The owner
            manages channels and deletion.
          </p>
          <Button
            variant="danger"
            size="sm"
            icon={<LogOut size={14} />}
            disabled={busy}
            onClick={() => void leave()}
          >
            Leave server
          </Button>
        </div>
      )}
    </Modal>
  );
}
