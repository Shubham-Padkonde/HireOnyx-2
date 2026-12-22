import * as Switch from '@radix-ui/react-switch';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

export default function ThemeSwitch({ className = '' }) {
  const theme = useTheme();
  if (!theme) return null;
  return (
    <Switch.Root
      aria-label="Dark mode"
      title={theme.dark ? 'Switch to light mode' : 'Switch to dark mode'}
      className={`theme-switch ${className}`}
      checked={theme.dark}
      onCheckedChange={theme.toggle}
    >
      <span aria-hidden="true" className="theme-track">
        <Sun size={16} strokeWidth={2.1} />
        <Moon size={16} strokeWidth={2.1} />
        <Switch.Thumb className="theme-knob">
          {theme.dark ? <Moon size={15} fill="currentColor" /> : <Sun size={16} />}
        </Switch.Thumb>
      </span>
    </Switch.Root>
  );
}
