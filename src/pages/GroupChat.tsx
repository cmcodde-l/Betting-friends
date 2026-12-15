import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { Chat } from "../components/Chat";
import { Icon } from "../components/ui";
import { useGroup } from "./GroupLayout";

export default function GroupChat() {
  const { group, who } = useGroup();
  const { session } = useAuth();
  return (
    <div className="screen ticket-screen">
      <header className="bar">
        <Link to={`/g/${group.id}`} className="back-crumb" aria-label={`Retour à ${group.name}`}><Icon name="back" size={18} /><span>{group.name}</span></Link>
        <h1 className="bar-title"><span className="name">Discussion</span></h1>
      </header>
      <Chat groupId={group.id} me={session!.user.id} who={who} />
    </div>
  );
}
