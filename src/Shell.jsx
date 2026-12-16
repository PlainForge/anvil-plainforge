import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { useAuth } from './context/AuthContext';
import { usePresence } from './hooks/usePresence';
import Sidebar from './components/Sidebar';
import Overview from './views/Overview';
import { useMediaQuery } from './hooks/useMediaQuery';
import ProjectView from './views/ProjectView';
import ContentItemDetail from './views/ContentItemDetail';
import TaskDetail from './views/TaskDetail';
import UserView from './views/UserView';
import SettingsView from './views/SettingsView';
import { CenterSpinner } from './components/EmptyState';
import TagHoverCards from './components/TagHoverCard';

// The rich-text editor is only downloaded when Notes is opened.
const NotesView = lazy(() => import('./views/NotesView'));
import { useKeyboardViewport } from './hooks/useKeyboardViewport';

// The app opens on the overview. On phones "/" is the navigation screen, so only the first load goes there.
let landed = false;

function Home() {
  const wide = useMediaQuery('(min-width: 769px)');
  return wide ? <Navigate to="/overview" replace /> : null;
}

export default function Shell() {
  const location = useLocation();
  const { profile } = useAuth();
  usePresence(profile.id);
  useKeyboardViewport();
  const navigate = useNavigate();

  useEffect(() => {
    if (landed) return;
    landed = true;
    if (location.pathname === '/') navigate('/overview', { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isHome = location.pathname === '/';
  // Project tabs (library ↔ chat) animate inside ProjectView, so they share one key here.
  // The notes list and an open note are one screen, so they share a key too.
  const routeKey = location.pathname.startsWith('/notes') ? '/notes' : location.pathname.replace(/^(\/projects\/[^/]+)\/chat$/, '$1');

  return (
    <div className={`shell ${isHome ? 'at-home' : 'at-detail'}`}>
      <Sidebar />
      <TagHoverCards />
      <main className="main">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={routeKey}
            className="route"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
          >
            <Routes location={location}>
              <Route path="/" element={<Home />} />
              <Route path="/overview" element={<Overview />} />
              <Route path="/projects/:projectId" element={<ProjectView />} />
              <Route path="/projects/:projectId/chat" element={<ProjectView tab="chat" />} />
              <Route path="/projects/:projectId/items/:itemId" element={<ContentItemDetail />} />
              <Route path="/projects/:projectId/tasks/:taskId" element={<TaskDetail />} />
              <Route path="/users/:userId" element={<UserView />} />
              <Route path="/settings" element={<SettingsView />} />
              <Route path="/notes" element={<Suspense fallback={<CenterSpinner />}><NotesView /></Suspense>} />
              <Route path="/notes/:noteId" element={<Suspense fallback={<CenterSpinner />}><NotesView /></Suspense>} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}
