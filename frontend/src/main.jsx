// frontend/src/main.jsx  — MUST be at the very top
// top of main.jsx or App.jsx
import { Buffer } from 'buffer';
window.Buffer = Buffer;



import React from 'react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';

const root = createRoot(document.getElementById('root'));
root.render(
  <StrictMode>
    <App />
  </StrictMode>
);
