import { useEffect, useState } from 'react';
import { MatchingContext } from './matchingContext';

// Keyed to the signed-in account by App. Only the skill names survive navigation.
export default function MatchingProvider({ children }) {
  const [skills, setSkills] = useState(null);

  useEffect(() => {
    // Versions before this one kept the full, unscoped profile on disk.
    try {
      localStorage.removeItem('hireonyx_resume_profile');
    } catch {
      // Storage can be disabled by the browser.
    }
  }, []);

  return (
    <MatchingContext.Provider value={{ skills, setSkills }}>
      {children}
    </MatchingContext.Provider>
  );
}
