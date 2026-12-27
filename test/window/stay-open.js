// VS Code only hides its window while it runs the tests of an extension, and closes it when they are done.
// The checks are in run.js, outside VS Code, so this test does not end by itself.
exports.run = () => new Promise(() => {});
