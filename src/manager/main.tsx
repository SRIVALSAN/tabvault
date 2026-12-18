import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Manager } from './Manager';
import '../styles/global.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Manager />
  </StrictMode>,
);
