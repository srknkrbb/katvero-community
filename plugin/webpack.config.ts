import base, { type Env } from './.config/webpack/webpack.config.ts';
export default async (env: Env) => {
  const config = await base(env);
  config.module!.rules!.push({test: /\.glb$/,type:'asset/inline'});
  return config;
};
