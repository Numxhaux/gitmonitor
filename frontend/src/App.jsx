import { Suspense, lazy } from "react";
import { Navigate, Routes, Route } from "react-router-dom";
import { Toaster } from "sonner";

import { ThemeProvider } from "./context/ThemeProvider";
import { useTheme } from "./context/themeContext";
import { AuthProvider } from "./context/AuthProvider";
import { useAuth } from "./context/authContext";

import "./App.css";

const LandingPage = lazy(() => import("./Pages/LandingPage/LandingPage"));
const AppLayout = lazy(() => import("./Components/Layout/Applayout"));
const Login = lazy(() => import("./auth/Login"));
const Register = lazy(() => import("./auth/Register"));
const ConnectGithub = lazy(() => import("./auth/ConnectGithub"));

function RequireAuth({ children }) {
  const { isAuthenticated } = useAuth();
  return isAuthenticated ? children : <Navigate to="/login" replace />;
}

function RedirectIfAuthenticated({ children }) {
  const { isAuthenticated } = useAuth();
  return isAuthenticated ? <Navigate to="/dashboard" replace /> : children;
}

function RouteFallback() {
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: "0.95rem",
        opacity: 0.75,
      }}
    >
      Loading...
    </div>
  );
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

      <Suspense fallback={<RouteFallback />}>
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
      </Suspense>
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