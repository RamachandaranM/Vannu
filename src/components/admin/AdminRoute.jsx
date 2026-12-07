import { Link, Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";

function Unauthorized() {
  return (
    <div className="grid min-h-[60vh] place-items-center px-4">
      <div className="panel max-w-md p-10 text-center">
        <div className="gate__icon" aria-hidden="true">🔒</div>
        <h1 className="mt-2 text-2xl font-extrabold text-text">403 — Unauthorized</h1>
        <p className="mt-2 text-text-muted">
          You need an admin account to access this area.
        </p>
        <div className="mt-6 flex justify-center">
          <Link to="/login" className="btn btn--brand">Go to Login</Link>
        </div>
      </div>
    </div>
  );
}

export default function AdminRoute() {
  const { user } = useAuth();

  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== "admin") return <Unauthorized />;

  return <Outlet />;
}
