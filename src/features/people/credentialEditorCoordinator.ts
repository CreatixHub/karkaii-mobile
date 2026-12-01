type Listener = () => void;

let activeOwner: symbol | null = null;

// Global credential revision.
let credentialRevision = 0;

const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export const credentialEditorCoordinator = {
  subscribe(listener: Listener): () => void {
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  },

  getSnapshot(): symbol | null {
    return activeOwner;
  },

  getRevision(): number {
    return credentialRevision;
  },

  invalidateCredentials(owner: symbol): boolean {
    if (activeOwner !== owner) {
      return false;
    }

    credentialRevision += 1;
    notify();

    return true;
  },

  isCurrentRevision(revision: number): boolean {
    return credentialRevision === revision;
  },

  acquire(owner: symbol): boolean {
    if (activeOwner !== null) {
      return false;
    }

    activeOwner = owner;
    notify();

    return true;
  },

  release(owner: symbol): void {
    if (activeOwner !== owner) {
      return;
    }

    activeOwner = null;
    notify();
  },

  isOwner(owner: symbol): boolean {
    return activeOwner === owner;
  },

  isBusy(): boolean {
    return activeOwner !== null;
  },
};
