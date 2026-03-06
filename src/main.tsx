import React from 'react';
import ReactDOM from 'react-dom/client';
import { CssBaseline, ThemeProvider, createTheme } from '@mui/material';
import App from './App';
import 'leaflet/dist/leaflet.css';
import './styles.css';

const theme = createTheme({
  palette: {
    primary: {
      main: '#c75b12'
    },
    secondary: {
      main: '#2f6f52'
    },
    background: {
      default: '#f9f4ea'
    }
  },
  shape: {
    borderRadius: 12
  },
  typography: {
    fontFamily: '"M PLUS 1p", "Yu Gothic", "Hiragino Kaku Gothic ProN", sans-serif'
  }
});

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <App />
    </ThemeProvider>
  </React.StrictMode>
);