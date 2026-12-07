import { AnimatePresence, motion } from 'motion/react';
import { useAuth } from './context/AuthContext';
import { DataProvider } from './context/DataContext';
import { AnvilMark } from './components/Icons';
import Login from './views/Login';
import Shell from './Shell';
import TooltipLayer from './components/Tooltip';
import { useLatestVersion } from './hooks/useLatestVersion';

function Splash() {
  return (
    <div className="splash">
      <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.3 }}>
        <AnvilMark size={56} />
      </motion.div>
    </div>
  );
}

export default function App() {
  const { status } = useAuth();
  useLatestVersion();
  const screen = status === 'ready' ? 'app' : status === 'loading' ? 'splash' : 'login';
  return (
    <>
    <TooltipLayer />
    <AnimatePresence mode="wait">
      <motion.div key={screen} className="fill" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
        {screen === 'app' ? (
          <DataProvider>
            <Shell />
          </DataProvider>
        ) : screen === 'splash' ? (
          <Splash />
        ) : (
          <Login />
        )}
      </motion.div>
    </AnimatePresence>
    </>
  );
}
