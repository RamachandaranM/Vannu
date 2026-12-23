import freshSel from "../assets/FreshSelection.jpg";
import freshSelWebp from "../assets/FreshSelection.webp";
import cleaning from "../assets/cleaning.jpg";
import cleaningWebp from "../assets/cleaning.webp";
import cutting from "../assets/cutting.jpg";
import cuttingWebp from "../assets/cutting.webp";
import drying from "../assets/drying.jpg";
import dryingWebp from "../assets/drying.webp";
import qc from "../assets/qualitycheck.jpg";
import qcWebp from "../assets/qualitycheck.webp";
import leaf from "../assets/leaf.png";

export const LEAF = leaf;

/* Hero carousel — food imagery only. Slide 1 lives in public/assets under a
   stable URL so index.html can <link rel="preload"> it before any JS runs
   (it's the LCP image); the rest are bundled with WebP twins. */
export const HERO_SLIDES = [
  { img: "/assets/hero-fresh.jpg", imgWebp: "/assets/hero-fresh.webp", alt: "Fresh fruit" },
  { img: freshSel, imgWebp: freshSelWebp, alt: "Freshly picked produce" },
  { img: cutting, imgWebp: cuttingWebp, alt: "Fruit being cut on a wooden board" },
  { img: drying, imgWebp: dryingWebp, alt: "Fruit slices drying for powder" },
];

export const PROCESS_STEPS = [
  { img: freshSel, imgWebp: freshSelWebp, title: "Fresh Selection", desc: "We start with ripe bananas and sugarcane, chosen for flavour and natural sweetness." },
  { img: cleaning, imgWebp: cleaningWebp, title: "Cleaning & Washing", desc: "Every batch is carefully cleaned to remove dirt and impurities before processing." },
  { img: cutting, imgWebp: cuttingWebp, title: "Cutting & Preparation", desc: "Produce is chopped and prepared for dehydration." },
  { img: drying, imgWebp: dryingWebp, title: "Drying / Dehydration", desc: "We use low-temperature drying to preserve colour and aroma." },
  { img: qc, imgWebp: qcWebp, title: "Quality Check & Packaging", desc: "Each batch is checked for texture and moisture, then packed in airtight containers to keep it fresh." },
];

export const PRODUCT_RANGE = [
  { title: "Banana Powder", desc: "Stone-ground ripe banana for smoothies, milk and baking. No added sugar." },
  { title: "Sugarcane Powder", desc: "Whole-cane sweetness for drinks and desserts, with natural molasses." },
  { title: "Banana Powder Premium", desc: "The same stone-ground banana powder in a larger 500g pack." },
  { title: "Banana Family Pack", desc: "A 1kg value pack for daily smoothies, baking and family use." },
];

export const VALUE_PROPS = [
  { icon: "🍌", title: "Made from Fruit", desc: "Ripe fruit, slowly dried and stone-ground — no added sugar." },
  { icon: "🧺", title: "Small Batches", desc: "Prepared in small batches and packed airtight for freshness." },
  { icon: "🚚", title: "Free Shipping", desc: "Free delivery on all orders above ₹500." },
];
