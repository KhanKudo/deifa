import * as vscode from 'vscode';
import { renderPDF } from './render';
import * as pb from '@puppeteer/browsers'

async function fsExists(uri: vscode.Uri): Promise<boolean> {
	return vscode.workspace.fs.stat(uri).then(() => true, () => false)
}

export function activate(context: vscode.ExtensionContext) {
	const pbCache = vscode.Uri.joinPath(context.extensionUri, '.puppeteer-cache').fsPath

	async function checkBrowser(): Promise<null | pb.InstalledBrowser> {
		const list = await pb.getInstalledBrowsers({ cacheDir: pbCache })
		const chromium = list.find(b => b.browser === pb.Browser.CHROMIUM)
		if (!chromium) {
			const res = await vscode.window.showInformationMessage('You don\'t appear to have Chromium installed. Do you want to install it?', 'Install', 'Cancel')
			if (res === 'Install') {
				const browser = await vscode.window.withProgress({ title: 'Chromium', location: vscode.ProgressLocation.Notification, cancellable: false }, (progress, token) => {
					progress.report({ increment: 0 })
					let lastBytes = 0
					return pb.install({
						browser: pb.Browser.CHROMIUM,
						cacheDir: pbCache,
						buildId: '1400030',
						downloadProgressCallback(downloadedBytes, totalBytes) {
							if (downloadedBytes === totalBytes) {
								progress.report({
									increment: 100,
									message: "Installing"
								})
							}
							else {
								progress.report({
									increment: 100 * (downloadedBytes - lastBytes) / totalBytes,
									message: `Downloading (${Math.floor(downloadedBytes / totalBytes * 100)}%)...`
								})
								lastBytes = downloadedBytes
							}
						}
					})
				})

				vscode.window.showInformationMessage('Successfully installed Chromium Browser!')

				return browser
			}
			else {
				vscode.window.showErrorMessage('Missing required Chromium Browser!')
				return null
			}
		}
		return chromium
	}

	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.start', async () => {
		const browser = await checkBrowser()

		if (!browser)
			return

		console.log(browser.executablePath)
		pb.launch({ detached: true, executablePath: browser.executablePath, args: ['"https://developer.mozilla.org/en-US/"'] })

		return;

		// const workspaceFolder = vscode.workspace.workspaceFolders?.[0]

		// if (!workspaceFolder) {
		// 	vscode.window.showErrorMessage('Cannot start Document Environment Session because no workspace folder is currently open. Open a Folder and try again.')
		// 	return
		// }
		// else if (vscode.workspace.workspaceFolders!.length > 1) {
		// 	vscode.window.showErrorMessage('Cannot start Document Environment Session because multiple workspace folders are currently open. Open only one folder and try again.')
		// 	return
		// }

		// const settingsUri = vscode.Uri.joinPath(workspaceFolder.uri, '.vscode/settings.json')
		// const extensionsUri = vscode.Uri.joinPath(workspaceFolder.uri, '.vscode/extensions.json')
		// const htmlSnippetsSrcUri = vscode.Uri.joinPath(context.extensionUri, 'src/custom-elements.code-snippets')
		// const htmlSnippetsDstUri = vscode.Uri.joinPath(workspaceFolder.uri, '.vscode/custom-elements.code-snippets')
		// const htmlDataSrcUri = vscode.Uri.joinPath(context.extensionUri, 'src/html.html-data.json')
		// const htmlDataDstUri = vscode.Uri.joinPath(workspaceFolder.uri, '.vscode/html.html-data.json')

		// let conf: any = {}

		// const settingsExist = await fsExists(settingsUri)

		// if (settingsExist)
		// 	conf = await vscode.workspace.fs.readFile(settingsUri).then(buf => vscode.workspace.decode(buf).then(str => JSON.parse(str)))

		// conf['cSpell.language'] ??= 'en,de-at,scientific-terms-us'
		// conf['cSpell.words'] ??= ['deifa']
		// conf['html.customData'] ??= ['.vscode/html.html-data.json']

		// conf['liveServer.settings.port'] ??= 5500
		// conf['liveServer.settings.showOnStatusbar'] ??= false
		// conf['liveServer.settings.NoBrowser'] ??= true
		// conf['liveServer.settings.ignoreFiles'] ??= [
		// 	".vscode/**",
		// 	"node_modules/**",
		// 	"**/*.scss",
		// 	"**/*.sass",
		// 	"**/*.ts"
		// ]
		// conf['liveServer.settings.donotVerifyTags'] ??= true
		// conf['liveServer.settings.donotShowInfoMsg'] ??= true
		// conf['liveServer.settings.mount'] ??= [['/deifa', './.deifa']]

		// await vscode.workspace.fs.writeFile(settingsUri, await vscode.workspace.encode(JSON.stringify(conf, undefined, 4)))

		// conf = {
		// 	"recommendations": [
		// 		"streetsidesoftware.code-spell-checker",
		// 		"streetsidesoftware.code-spell-checker-austrian-german",
		// 		"streetsidesoftware.code-spell-checker-scientific-terms",
		// 		"aaron-bond.better-comments",
		// 		"christian-kohler.path-intellisense"
		// 	]
		// }

		// const extsExists = await fsExists(extensionsUri)

		// if (extsExists) {
		// 	const { recommendations, unwantedRecommendations } = await vscode.workspace.fs.readFile(extensionsUri).then(buf => vscode.workspace.decode(buf).then(str => JSON.parse(str)))
		// 	if (recommendations) {
		// 		conf.recommendations ??= []
		// 		for (const ext of recommendations)
		// 			if (!conf.recommendations.includes(ext))
		// 				conf.recommendations.push(ext)
		// 	}
		// 	if (unwantedRecommendations) {
		// 		conf.unwantedRecommendations ??= []
		// 		for (const ext of unwantedRecommendations)
		// 			if (!conf.unwantedRecommendations.includes(ext))
		// 				conf.unwantedRecommendations.push(ext)
		// 	}
		// }

		// await vscode.workspace.fs.writeFile(extensionsUri, await vscode.workspace.encode(JSON.stringify(conf, undefined, 4)))

		// if (!await fsExists(htmlDataDstUri))
		// 	await vscode.workspace.fs.copy(htmlDataSrcUri, htmlDataDstUri)

		// if (!await fsExists(htmlSnippetsDstUri))
		// 	await vscode.workspace.fs.copy(htmlSnippetsSrcUri, htmlSnippetsDstUri)

		// const srcUri = vscode.Uri.joinPath(context.extensionUri, 'root-folder')
		// const dstUri = vscode.Uri.joinPath(workspaceFolder.uri, '.deifa')
		// const dstExists = await fsExists(dstUri)
		// if (!dstExists) {
		// 	await vscode.workspace.fs.copy(srcUri, dstUri, { overwrite: false })
		// }

		// vscode.commands.executeCommand('extension.liveServer.goOnline')
	}))

	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.print-single', async () => {
		return renderPDF(false, false)
	}))
	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.print-double', async () => {
		return renderPDF(true, false)
	}))
	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.manual-single', async () => {
		return renderPDF(false, true)
	}))
	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.manual-double', async () => {
		return renderPDF(true, true)
	}))
}

export function deactivate() {
	vscode.commands.executeCommand('extension.liveServer.goOffline')
}
