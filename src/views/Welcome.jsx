import { motion } from 'motion/react';
import { MousePointerClick } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';

export default function Welcome() {
  const { profile } = useAuth();
  const { myProjects, users } = useData();
  const online = users.filter((u) => u.isOnline).length;
  return (
    <div className="welcome">
      <motion.div className="welcome-inner" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.3 }}>
        <div className="welcome-icon">
          <MousePointerClick size={30} />
        </div>
        <h2>Welcome back, {profile.displayName.split(' ')[0]}</h2>
        <p className="muted">Click on a project or a user to start.</p>
        <div className="welcome-stats">
          <div>
            <strong>{myProjects.length}</strong>
            <span>{myProjects.length === 1 ? 'project' : 'projects'}</span>
          </div>
          <div>
            <strong>{users.length}</strong>
            <span>members</span>
          </div>
          <div>
            <strong>{online}</strong>
            <span>online now</span>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
