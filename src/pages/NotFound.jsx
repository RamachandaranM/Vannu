import { Link } from "react-router-dom";
import Seo from "../components/common/Seo";

export default function NotFound() {
  return (
    <div className="container page-block">
      <Seo title="Page Not Found" noindex path="/404" />
      <div className="gate">
        <div className="gate__icon">🍌</div>
        <h1>Page not found</h1>
        <p>The page you're looking for doesn't exist or has moved.</p>
        <div className="gate__cta">
          <Link className="btn btn--brand" to="/">Back to Home</Link>
          <Link className="btn btn--outline" to="/products">Shop products</Link>
        </div>
      </div>
    </div>
  );
}
