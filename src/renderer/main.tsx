import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installMock } from './mock';
import './styles.css';

if (!window.clipkit) installMock();
document.documentElement.dataset.platform = navigator.userAgent.includes('Mac') ? 'mac' : 'win';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
