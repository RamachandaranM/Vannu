import freshSel from "../assets/FreshSelection.jpg";
import freshFV from "../assets/Freshfruitsandvegetables.jpg";
import cleaning from "../assets/cleaning.jpg";
import cutting from "../assets/cutting.jpg";
import drying from "../assets/drying.jpg";
import qc from "../assets/qualitycheck.jpg";
import leaf from "../assets/leaf.png";

export const LEAF = leaf;

/* Hero carousel — food imagery only */
export const HERO_SLIDES = [
  { img: freshFV, alt: "Fresh fruit" },
  { img: freshSel, alt: "Freshly picked produce" },
  { img: cutting, alt: "Fruit being cut on a wooden board" },
  { img: drying, alt: "Fruit slices drying for powder" },
];

export const PROCESS_STEPS = [
  { img: freshSel, title: "Fresh Selection", desc: "We start with ripe bananas and sugarcane, chosen for flavour and natural sweetness." },
  { img: cleaning, title: "Cleaning & Washing", desc: "Every batch is carefully cleaned to remove dirt and impurities before processing." },
  { img: cutting, title: "Cutting & Preparation", desc: "Produce is chopped and prepared for dehydration." },
  { img: drying, title: "Drying / Dehydration", desc: "We use low-temperature drying to preserve colour and aroma." },
  { img: qc, title: "Quality Check & Packaging", desc: "Each batch is checked for texture and moisture, then packed in airtight containers to keep it fresh." },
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
