import Hero from "../components/home/Hero";
import ValueProps from "../components/home/ValueProps";
import Seo from "../components/common/Seo";

export default function Home() {
  return (
    <>
      <Seo
        title="Fruit Powders Made from Ripe Fruit"
        description="Vannu makes banana and sugarcane powders from ripe fruit — slowly dried and stone-ground. No added sugar, no preservatives. Free shipping on qualifying orders."
        path="/"
      />
      <Hero />
      <ValueProps />  
    </>
  );
}