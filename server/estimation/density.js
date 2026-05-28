const FOOD_DENSITY = {
  water_like: 1.00,
  beverage: 1.00,
  soup: 0.98,
  sauce: 0.95,
  dressing: 0.93,
  cooked_vegetable: 0.85,
  raw_vegetable: 0.72,
  cooked_meat: 0.90,
  raw_meat: 0.95,
  fish_cooked: 0.85,
  fish_raw: 0.92,
  tofu: 0.80,
  egg_cooked: 0.78,
  cooked_rice: 0.75,
  cooked_pasta: 0.70,
  bread: 0.35,
  cake: 0.45,
  cheese_hard: 0.85,
  cheese_soft: 0.65,
  nuts: 0.60,
  oil: 0.92,
  butter: 0.91,
  ice_cream: 0.55,
  yogurt: 0.95,
  fruit_raw: 0.80,
  potato_cooked: 0.75,
  pizza: 0.70,
  default: 0.85,
};

function classifyDensityCategory(componentName, preparation) {
  const name = String(componentName || "").toLowerCase();
  const prep = String(preparation || "").toLowerCase();

  if (name.includes("water") || name.includes("juice") || name.includes("soda") || name.includes("coffee") || name.includes("tea")) return "beverage";
  if (name.includes("soup") || name.includes("stew") || name.includes("broth")) return "soup";
  if (name.includes("sauce") || name.includes("gravy") || name.includes("curry") || name.includes("masala")) return "sauce";
  if (name.includes("dressing") || name.includes("vinaigrette")) return "dressing";
  if (name.includes("oil") || name.includes("ghee")) return "oil";
  if (name.includes("butter")) return "butter";
  if (name.includes("ice cream") || name.includes("gelato") || name.includes("sorbet")) return "ice_cream";
  if (name.includes("yogurt") || name.includes("yoghurt")) return "yogurt";
  if (name.includes("cheese") && (name.includes("soft") || name.includes("cream") || name.includes("ricotta") || name.includes("mozzarella") || name.includes("cottage"))) return "cheese_soft";
  if (name.includes("cheese")) return "cheese_hard";
  if (name.includes("bread") || name.includes("toast") || name.includes("bun") || name.includes("roll")) return "bread";
  if (name.includes("cake") || name.includes("muffin") || name.includes("pastry") || name.includes("donut")) return "cake";
  if (name.includes("nut") || name.includes("almond") || name.includes("walnut") || name.includes("seed")) return "nuts";
  if (name.includes("pizza")) return "pizza";
  if (name.includes("egg") || name.includes("omelet")) return "egg_cooked";
  if (name.includes("rice") || name.includes("risotto") || name.includes("pilaf")) return "cooked_rice";
  if (name.includes("pasta") || name.includes("spaghetti") || name.includes("noodle")) return "cooked_pasta";
  if (name.includes("potato") || name.includes("fries") || name.includes("mash")) return "potato_cooked";
  if (name.includes("tofu") || name.includes("tempeh")) return "tofu";
  if (name.includes("chicken") || name.includes("beef") || name.includes("pork") || name.includes("lamb") || name.includes("steak") || name.includes("meat")) {
    return prep.includes("fried") || prep.includes("grilled") || prep.includes("roasted") || prep.includes("baked") ? "cooked_meat" : "raw_meat";
  }
  if (name.includes("fish") || name.includes("salmon") || name.includes("tuna") || name.includes("shrimp") || name.includes("seafood")) {
    return prep.includes("fried") || prep.includes("grilled") || prep.includes("baked") ? "fish_cooked" : "fish_raw";
  }
  if (name.includes("fruit") || name.includes("apple") || name.includes("banana") || name.includes("orange") || name.includes("berry") || name.includes("grape") || name.includes("melon")) return "fruit_raw";
  if (prep.includes("raw") || name.includes("salad") || name.includes("greens") || name.includes("lettuce") || name.includes("spinach") || name.includes("kale")) return "raw_vegetable";
  if (name.includes("broccoli") || name.includes("cauliflower") || name.includes("carrot") || name.includes("pepper") || name.includes("onion") || name.includes("vegetable") || name.includes("sprout") || name.includes("celery") || name.includes("squash") || name.includes("zucchini") || name.includes("cucumber") || name.includes("tomato")) {
    return prep.includes("cooked") || prep.includes("steamed") || prep.includes("roasted") || prep.includes("fried") ? "cooked_vegetable" : "raw_vegetable";
  }

  return "default";
}

function getDensity(componentName, preparation) {
  const category = classifyDensityCategory(componentName, preparation);
  return FOOD_DENSITY[category] || FOOD_DENSITY.default;
}

function estimateGramsFromVolume(volumeMl, componentName, preparation) {
  const density = getDensity(componentName, preparation);
  return Math.round(volumeMl * density);
}

module.exports = {
  FOOD_DENSITY,
  classifyDensityCategory,
  getDensity,
  estimateGramsFromVolume,
};
