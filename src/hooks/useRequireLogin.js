import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

/* Guests and signed-out visitors may browse the catalog, but shopping
   (basket, checkout) needs a real account — bounce them to the login
   page and send them back where they were once signed in. */
export default function useRequireLogin(notice = "Please login to continue shopping.") {
  const { isAuthed } = useAuth();
  const navigate = useNavigate();

  return useCallback(() => {
    if (isAuthed) return true;
    const from = window.location.pathname + window.location.search;
    navigate("/login", { state: { from, notice } });
    return false;
  }, [isAuthed, navigate, notice]);
}
