import React, { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/authContext";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

import {
  GitFork as Github,
  Activity,
  Zap,
  Bot,
  ArrowRight,
  Bell,
  Shield,
  Code2,
  Webhook,
} from "lucide-react";

import ThemeToggle from "../../Components/ThemeToggle/ThemeToggle";
import "./LandingPage.css";

gsap.registerPlugin(ScrollTrigger);

const featItems = [
  [
    Webhook,
    "Real-time Webhooks",
    "Connect your repositories via GitHub webhooks and receive events instantly as they happen.",
    "feature-card-icon--blue",
  ],
  [
    Activity,
    "Event Timeline",
    "Track every push, pull request, and issue with a detailed, filterable activity timeline.",
    "feature-card-icon--purple",
  ],
  [
    Bell,
    "Recent Activity",
    "Review webhook events across all your monitored repositories in one place.",
    "feature-card-icon--warning",
  ],
  [
    Shield,
    "Secure & Reliable",
    "Webhook signature verification ensures every event is authenticated and trustworthy.",
    "feature-card-icon--green",
  ],
  [
    Code2,
    "Commit Details",
    "Inspect stored commit messages, authors, timestamps, and changed file names.",
    "feature-card-icon--blue",
  ],
  [
    Zap,
    "Repository-specific",
    "Choose which GitHub repositories and event types you want to monitor.",
    "feature-card-icon--purple",
  ],
];

const steps = [
  [
    Webhook,
    "01",
    "Connect a Repository",
    "Link your GitHub account, choose an accessible repository, and configure its webhook.",
  ],
  [
    Activity,
    "02",
    "Events Flow In",
    "Pushes, pull requests, and issues are received from GitHub and stored for the dashboard.",
  ],
  [
    Bot,
    "03",
    "Monitor & Analyze",
    "View activity on your dashboard, filter events, and ask the AI assistant about changes.",
  ],
];

const animateOnScroll = (
  selector,
  duration = 0.7,
  delay = 0.1,
  direction = "y",
) => {
  gsap.utils.toArray(selector).forEach((el, i) => {
    gsap.fromTo(
      el,
      {
        autoAlpha: 0,
        [direction]: direction === "x" ? -30 : 40,
      },
      {
        autoAlpha: 1,
        [direction]: 0,
        duration,
        delay: i * delay,
        ease: "power3.out",
        scrollTrigger: {
          trigger: el,
          start: "top 85%",
          toggleActions: "play none none none",
          once: true,
        },
      },
    );
  });
};

function LandingPage() {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const landingRef = useRef(null);
  const aiSectionRef = useRef(null);

  useEffect(() => {
    const ctx = gsap.context(() => {
      gsap
        .timeline({ defaults: { ease: "power2.out" } })
        .from(".hero-badge", {
          opacity: 0,
          y: 20,
          duration: 0.6,
        })
        .from(
          ".hero-title",
          {
            opacity: 0,
            y: 30,
            duration: 0.8,
          },
          "-=0.4",
        )
        .from(
          ".hero-subtitle",
          {
            opacity: 0,
            y: 20,
            duration: 0.7,
          },
          "-=0.5",
        )
        .from(
          ".hero-buttons",
          {
            opacity: 0,
            y: 20,
            duration: 0.6,
          },
          "-=0.4",
        )
        .from(
          ".hero-preview",
          {
            opacity: 0,
            scale: 0.95,
            y: 40,
            duration: 1,
          },
          "-=0.5",
        );

      gsap.from(".preview-live-data", {
        opacity: 0,
        y: 20,
        duration: 0.5,
        delay: 0.8,
        ease: "power2.out",
      });

      animateOnScroll(".feature-card");
      animateOnScroll(".step-item", 0.6, 0.12, "x");
      animateOnScroll(".step-connector", 0.5, 0.15);

      if (aiSectionRef.current) {
        gsap.fromTo(
          ".ai-section-content",
          {
            autoAlpha: 0,
            y: 40,
          },
          {
            autoAlpha: 1,
            y: 0,
            duration: 0.8,
            ease: "power3.out",
            scrollTrigger: {
              trigger: aiSectionRef.current,
              start: "top 85%",
              toggleActions: "play none none none",
              once: true,
            },
          },
        );
      }

      requestAnimationFrame(() => ScrollTrigger.refresh());
    }, landingRef);

    return () => ctx.revert();
  }, []);

  const go = (path) => navigate(path);

  return (
    <div ref={landingRef} className="landing">
      {/* NAVBAR */}

      <nav className="landing-nav glass-strong">
        <div className="landing-nav-brand">
          <Github size={22} />
          <span>GitHub Monitor</span>
        </div>

        <div className="landing-nav-links">
          <a href="#features">Features</a>
          <a href="#how-it-works">How it works</a>
          <a href="#ai">AI Assistant</a>
        </div>

        <div className="landing-nav-auth">
          <ThemeToggle />
          {isAuthenticated ? (
            <button
              type="button"
              className="landing-nav-register"
              onClick={() => go("/dashboard")}
            >
              Dashboard
            </button>
          ) : (
            <>
              <button
                type="button"
                className="landing-nav-login"
                onClick={() => go("/login")}
              >
                Login
              </button>
              <button
                type="button"
                className="landing-nav-register"
                onClick={() => go("/register")}
              >
                Register
              </button>
            </>
          )}
        </div>
      </nav>

      {/* HERO */}

      <section className="landing-hero grid-bg">
        <div className="landing-hero-glow" />

        <div className="landing-hero-content">
          <div className="hero-badge">
            <span className="hero-badge-dot" />
            Webhook-powered GitHub monitoring
          </div>

          <h1 className="hero-title">
            GitHub repository monitoring, made clear.
          </h1>

          <p className="hero-subtitle">
            Track repository activity, commits, pull requests, issues, and
            contributor trends in one GitHub monitoring dashboard.
          </p>

          <div className="hero-buttons">
            <button className="btn-primary" onClick={() => go("/dashboard")}>
              Get Started
              <ArrowRight size={18} />
            </button>

            <button className="btn-secondary" onClick={() => go("/dashboard")}>
              View Dashboard
            </button>
          </div>
        </div>

        {/* DASHBOARD PREVIEW */}

        <div className="hero-preview">
          <div className="preview-window glass-strong">
            <div className="preview-window-header">
              <div className="preview-window-dots">
                <span />
                <span />
                <span />
              </div>

              <div className="preview-window-title">GitHub Monitor dashboard</div>

              <div className="preview-window-live">Repository data</div>
            </div>

            <div className="preview-window-body">
              <div className="preview-live-data">
                <Activity size={24} />
                <div>
                  <h3>Activity from your repositories</h3>
                  <p>
                    Connect a GitHub repository to see its stored events,
                    commits, pull requests, and issues here.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="preview-glow" />
        </div>
      </section>

      {/* FEATURES */}

      <section id="features" className="landing-features">
        <div className="landing-section-header">
          <h2>Everything you need to monitor your repositories</h2>

          <p>
            Powerful features that give you complete visibility into your GitHub
            activity.
          </p>
        </div>

        <div className="features-grid">
          {featItems.map(([Icon, title, description, iconClass]) => (
            <div className="feature-card" key={title}>
              <div className={`feature-card-icon ${iconClass}`}>
                <Icon size={22} />
              </div>

              <h3>{title}</h3>
              <p>{description}</p>
            </div>
          ))}
        </div>
      </section>

      {/* HOW IT WORKS */}

      <section id="how-it-works" className="landing-how grid-bg">
        <div className="landing-section-header">
          <h2>How it works</h2>

          <p>
            Three simple steps to get full visibility into your repositories.
          </p>
        </div>

        <div className="steps-container">
          {steps.map(([Icon, number, title, description], i) => (
            <React.Fragment key={number}>
              <div className="step-item">
                <div className="step-number">{number}</div>

                <div className="step-icon">
                  <Icon size={22} />
                </div>

                <h3>{title}</h3>

                <p>{description}</p>
              </div>

              {i < steps.length - 1 && <div className="step-connector" />}
            </React.Fragment>
          ))}
        </div>
      </section>

      {/* AI SECTION */}

      <section ref={aiSectionRef} id="ai" className="landing-ai">
        <div className="ai-section-content">
          <div className="ai-section-left">
            <div className="ai-section-badge">
              <Bot size={16} />
              AI-Powered
            </div>

            <h2>Ask your repository anything</h2>

            <p>
              The built-in AI assistant understands your repository activity.
              Ask about recent changes, contributor activity, or get a summary
              of what happened this week — all in natural language.
            </p>

            <button className="btn-primary" onClick={() => go("/ai")}>
              Try AI Assistant
              <ArrowRight size={18} />
            </button>
          </div>

          <div className="ai-section-right">
            <div className="ai-chat-preview glass-strong">
              <div className="ai-chat-message ai-chat-message--user">
                What happened today?
              </div>

              <div className="ai-chat-message ai-chat-message--ai">
                <Bot size={16} />

                <span>
                  The RAG assistant can summarize events and commit details
                  available from your connected repositories.
                </span>
              </div>

              <div className="ai-chat-message ai-chat-message--user">
                Who contributed recently?
              </div>

              <div className="ai-chat-message ai-chat-message--ai">
                <Bot size={16} />

                <span>
                  Ask a question to get a summary grounded in your repository
                  activity.
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>
      {/* FOOTER */}

      <footer className="landing-footer">
        <div className="landing-footer-content">
          <div className="landing-footer-brand">
            <Github size={20} />
            <span>GitHub Monitor</span>
          </div>

          <p className="landing-footer-tagline">
            Webhook-based repository activity monitoring for developers.
          </p>

          <div className="landing-footer-links">
            <a href="#features">Features</a>
            <a href="#how-it-works">How it works</a>
            <a href="#ai">AI Assistant</a>

            <button onClick={() => go("/dashboard")}>Dashboard</button>
          </div>
        </div>

        <div className="landing-footer-bottom">
          <span>Built for developers. Connect GitHub to load your repository data.</span>
        </div>
      </footer>
    </div>
  );
}

export default LandingPage;
