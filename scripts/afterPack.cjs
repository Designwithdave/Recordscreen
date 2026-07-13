const { rcedit } = require("rcedit");
const path = require("path");

exports.default = async function (context) {
  const { appOutDir, packager } = context;
  const productName = packager.appInfo.productName;
  const exePath = path.join(appOutDir, `${productName}.exe`);
  const iconPath = path.join(packager.projectDir, "build", "icon.ico");

  try {
    await rcedit(exePath, {
      icon: iconPath,
      "version-string": {
        ProductName: productName,
        FileDescription: `${productName} - Desktop Screen Recorder`,
        CompanyName: packager.appInfo.companyName || "Designwithdave",
      },
    });
    console.log(`[afterPack] Applied brand icon to ${path.basename(exePath)}`);
  } catch (err) {
    console.warn("[afterPack] rcedit failed:", err.message);
  }
};
