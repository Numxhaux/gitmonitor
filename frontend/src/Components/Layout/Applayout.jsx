import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import Dashboard from "../../Pages/Dashboard/Dashboard";
import Repositories from "../../Pages/Repositories/Repositories";
import Events from "../../Pages/Events/Events";
import BranchAnalytics from "../../Pages/Branches/BranchAnalytics";
import AI from "../../Pages/AI/AI";
import Settings from "../../Pages/Settings/Settings";
import Sidebar from "../../Components/Sidebar/Sidebar";
import Navbar from "../../Components/Navbar/Navbar";
import { getCurrentUser } from "../../api/auth.api";
import { getRepositories } from "../../api/repository.api";

const AppLayout = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [repositories, setRepositories] = useState([]);
  const [user, setUser] = useState(null);
  const [selectedRepositoryId, setSelectedRepositoryId] = useState(
    () => localStorage.getItem("selectedRepositoryId") || ""
  );

  const loadRepositories = useCallback(async () => {
    try {
      const response = await getRepositories();
      setRepositories(response.repositories);
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to load repositories");
      throw error;
    }
  }, []);

  useEffect(() => {
    const loadAccount = async () => {
      try {
        const response = await getCurrentUser();
        setUser(response.user);
      } catch (error) {
        if (error.response?.status === 401 || error.response?.status === 404) {
          localStorage.removeItem("token");
          navigate("/login", { replace: true });
          return;
        }
        toast.error(error.response?.data?.message || "Unable to load your account");
      }
    };

    void Promise.resolve().then(() => {
      loadAccount();
      return loadRepositories();
    }).catch(() => {});
  }, [loadRepositories, navigate]);

  const activeRepositoryId = repositories.some(
    (repository) => repository.id === selectedRepositoryId
  ) ? selectedRepositoryId : "";

  useEffect(() => {
    if (selectedRepositoryId && !activeRepositoryId) {
      localStorage.removeItem("selectedRepositoryId");
    }
  }, [activeRepositoryId, selectedRepositoryId]);

  const handleSelectRepository = (repositoryId) => {
    setSelectedRepositoryId(repositoryId);
    if (repositoryId) {
      localStorage.setItem("selectedRepositoryId", repositoryId);
    } else {
      localStorage.removeItem("selectedRepositoryId");
    }
  };

  const handleNavigate = (target) => {
    setMobileNavOpen(false);
    window.scrollTo(0, 0);
    navigate(`/${target}`);
  };

  const monitoredCount = repositories.filter(
    (repository) => repository.monitoringEnabled && repository.webhookActive
  ).length;

  return (
    <div className="app-layout">
      <Sidebar
        page={location.pathname.split("/")[1]}
        monitoredCount={monitoredCount}
        onNavigate={handleNavigate}
        mobileNavOpen={mobileNavOpen}
        setMobileNavOpen={setMobileNavOpen}
      />

      <div className="app-main">
        <Navbar
          repositories={repositories}
          selectedRepositoryId={activeRepositoryId}
          setSelectedRepositoryId={handleSelectRepository}
          user={user}
          onNavigate={handleNavigate}
          onMobileMenu={() => setMobileNavOpen(true)}
        />

        <main className="app-content">
          <Routes>
            <Route
              path="/dashboard"
              element={
                <Dashboard
                  selectedRepositoryId={activeRepositoryId}
                  selectedRepository={repositories.find(
                    (repository) => repository.id === activeRepositoryId
                  )}
                  onNavigate={handleNavigate}
                />
              }
            />
            <Route
              path="/events"
              element={<Events key={activeRepositoryId} selectedRepositoryId={activeRepositoryId} />}
            />
            <Route
              path="/branches"
              element={
                <BranchAnalytics
                  selectedRepositoryId={activeRepositoryId}
                  selectedRepository={repositories.find(
                    (repository) => repository.id === activeRepositoryId
                  )}
                />
              }
            />
            <Route
              path="/repositories"
              element={
                <Repositories
                  repositories={repositories}
                  user={user}
                  onRefresh={loadRepositories}
                  onSelectRepository={handleSelectRepository}
                  onNavigate={handleNavigate}
                />
              }
            />
            <Route path="/ai" element={<AI />} />
            <Route
              path="/settings"
              element={<Settings user={user} onUserUpdate={setUser} />}
            />
            <Route path="*" element={<Dashboard onNavigate={handleNavigate} />} />
          </Routes>
        </main>
      </div>
    </div>
  );
};

export default AppLayout;
