// Builds either the instructor app (default) or the pupil site (APP_VARIANT=pupil).
// Both share this codebase; the pupil site has its own routes folder.
module.exports = ({ config }) => {
  if (process.env.APP_VARIANT !== 'pupil') return config;

  return {
    ...config,
    name: 'My Driving Lessons',
    plugins: config.plugins.map((plugin) =>
      plugin === 'expo-router' ? ['expo-router', { root: './src/pupil-app' }] : plugin
    ),
  };
};
