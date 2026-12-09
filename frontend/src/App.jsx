import { Navigate, Routes, Route } from "react-router-dom";
import { Toaster } from "sonner";

import { ThemeProvider } from "./context/ThemeProvider";
import { useTheme } from "./context/themeContext";
import { AuthProvider } from "./context/AuthProvider";
import { useAuth } from "./context/authContext";
import LandingPage from "./Pages/LandingPage/LandingPage";
import AppLayout from "./Components/Layout/Applayout";
import Login from "./auth/Login";
import Register from "./auth/Register";
import ConnectGithub from "./auth/ConnectGithub";

import "./App.css";

function RequireAuth({ children }) {
  const { isAuthenticated } = useAuth();
  return isAuthenticated ? children : <Navigate to="/login" replace />;
}

function RedirectIfAuthenticated({ children }) {
  const { isAuthenticated } = useAuth();
  return isAuthenticated ? <Navigate to="/dashboard" replace /> : children;
}

function AppShell() {
  const { theme } = useTheme();

  return (
    <>
      <Toaster
        position="top-right"
        theme={theme}
        closeButton
        toastOptions={{
          duration: 3000,
          className: "app-toast",
        }}
      />

      <Routes>
        <Route path="/" element={<LandingPage />} />

        <Route
          path="/login"
          element={<RedirectIfAuthenticated><Login /></RedirectIfAuthenticated>}
        />

        <Route
          path="/register"
          element={<RedirectIfAuthenticated><Register /></RedirectIfAuthenticated>}
        />

        <Route
          path="/connect-github"
          element={<RequireAuth><ConnectGithub /></RequireAuth>}
        />

        <Route
          path="/*"
          element={<RequireAuth><AppLayout /></RequireAuth>}
        />
      </Routes>
    </>
  );
}

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;