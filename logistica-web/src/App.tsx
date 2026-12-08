import { canWatchBoard, logout, useSession } from './session.js';
import { LoginScreen } from './components/LoginScreen.js';
import { Console } from './components/Console.js';

export function App() {
  const session = useSession();
  if (session.status === 'loading') return <div className="center muted">Loading…</div>;
  if (session.status === 'signedOut') return <LoginScreen />;
  if (!canWatchBoard(session.user)) {
    return (
      <div className="center">
        <div className="card narrow">
          <h1>No access to the live board</h1>
          <p className="muted">
            This console is for owners and managers who dispatch, track or report. Ask the owner to give your
            account one of those permissions.
          </p>
          <button className="btn" onClick={() => void logout()}>Sign out</button>
        </div>
      </div>
    );
  }
  return <Console user={session.user} orgName={session.orgName} />;
}
