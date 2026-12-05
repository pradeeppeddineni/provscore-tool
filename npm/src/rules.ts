import RULES from "./data/rules.json" with { type: "json" };
export const rules: any = RULES;
export const fp = (section: string) => rules.feature_params[section];
