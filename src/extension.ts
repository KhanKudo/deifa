import * as vscode from 'vscode';
import { openBrowserPreview, renderPDF } from './render';

async function fsExists(uri: vscode.Uri): Promise<boolean> {
	return vscode.workspace.fs.stat(uri).then(() => true, () => false)
}

function getWorkspaceUri(): vscode.Uri | null {
	const workspaceUri = vscode.workspace.workspaceFolders?.[0]?.uri

	if (!workspaceUri) {
		vscode.window.showErrorMessage('Cannot start Document Environment Session because no workspace folder is currently open. Open a Folder and try again.')
		return null
	}
	else if (vscode.workspace.workspaceFolders!.length > 1) {
		vscode.window.showErrorMessage('Cannot start Document Environment Session because multiple workspace folders are currently open. Open only one folder and try again.')
		return null
	}
	else
		return workspaceUri
}

export function activate(context: vscode.ExtensionContext) {
	async function setupDirectory(): Promise<{ workspaceUri: null, settings: null, extensions: null } | { workspaceUri: vscode.Uri, settings: Record<string, any>, extensions: { recommendations?: string[], unwantedRecommendations?: string[] } }> {
		const workspaceUri = getWorkspaceUri()

		if (!workspaceUri)
			return { workspaceUri: null, settings: null, extensions: null }

		const settingsUri = vscode.Uri.joinPath(workspaceUri, '.vscode/settings.json')
		const extensionsUri = vscode.Uri.joinPath(workspaceUri, '.vscode/extensions.json')
		const htmlSnippetsSrcUri = vscode.Uri.joinPath(context.extensionUri, 'src/custom-elements.code-snippets')
		const htmlSnippetsDstUri = vscode.Uri.joinPath(workspaceUri, '.vscode/custom-elements.code-snippets')
		const htmlDataSrcUri = vscode.Uri.joinPath(context.extensionUri, 'src/html.html-data.json')
		const htmlDataDstUri = vscode.Uri.joinPath(workspaceUri, '.vscode/html.html-data.json')

		const settings: any = {}

		const settingsExist = await fsExists(settingsUri)

		if (settingsExist)
			Object.assign(settings, await vscode.workspace.fs.readFile(settingsUri).then(buf => vscode.workspace.decode(buf).then(str => JSON.parse(str))))

		settings['cSpell.language'] ??= 'en,de-at,scientific-terms-us'
		settings['cSpell.words'] ??= ['deifa']
		settings['html.customData'] ??= ['.vscode/html.html-data.json']

		settings['liveServer.settings.port'] ??= 5500
		settings['liveServer.settings.showOnStatusbar'] ??= false
		settings['liveServer.settings.NoBrowser'] ??= true
		settings['liveServer.settings.ignoreFiles'] ??= [
			".vscode/**",
			"node_modules/**",
			"**/*.scss",
			"**/*.sass",
			"**/*.ts"
		]
		settings['liveServer.settings.donotVerifyTags'] ??= true
		settings['liveServer.settings.donotShowInfoMsg'] ??= true
		settings['liveServer.settings.mount'] ??= [['/deifa', './.deifa']]

		await vscode.workspace.fs.writeFile(settingsUri, await vscode.workspace.encode(JSON.stringify(settings, undefined, 4)))

		const exts: { recommendations?: string[], unwantedRecommendations?: string[] } = {
			"recommendations": [
				"streetsidesoftware.code-spell-checker",
				"streetsidesoftware.code-spell-checker-austrian-german",
				"streetsidesoftware.code-spell-checker-scientific-terms",
				"aaron-bond.better-comments",
				"christian-kohler.path-intellisense"
			]
		}

		const extsExists = await fsExists(extensionsUri)

		if (extsExists) {
			const { recommendations, unwantedRecommendations } = await vscode.workspace.fs.readFile(extensionsUri).then(buf => vscode.workspace.decode(buf).then(str => JSON.parse(str)))
			if (recommendations) {
				exts.recommendations ??= []
				for (const ext of recommendations)
					if (!exts.recommendations.includes(ext))
						exts.recommendations.push(ext)
			}
			if (unwantedRecommendations) {
				exts.unwantedRecommendations ??= []
				for (const ext of unwantedRecommendations)
					if (!exts.unwantedRecommendations.includes(ext))
						exts.unwantedRecommendations.push(ext)
			}
		}

		await vscode.workspace.fs.writeFile(extensionsUri, await vscode.workspace.encode(JSON.stringify(exts, undefined, 4)))

		if (!await fsExists(htmlDataDstUri))
			await vscode.workspace.fs.copy(htmlDataSrcUri, htmlDataDstUri)

		if (!await fsExists(htmlSnippetsDstUri))
			await vscode.workspace.fs.copy(htmlSnippetsSrcUri, htmlSnippetsDstUri)

		const srcUri = vscode.Uri.joinPath(context.extensionUri, 'root-folder')
		const dstUri = vscode.Uri.joinPath(workspaceUri, '.deifa')
		const dstExists = await fsExists(dstUri)
		if (!dstExists) {
			await vscode.workspace.fs.copy(srcUri, dstUri, { overwrite: false })
		}

		if (!dstExists) {
			await new Promise(resolve => setTimeout(resolve, 3000))
		}

		return {
			workspaceUri,
			settings,
			extensions: exts
		}
	}

	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.start', async () => {
		const { workspaceUri, settings } = await setupDirectory()

		if (!workspaceUri)
			return

		vscode.commands.executeCommand('extension.liveServer.goOnline')

		const browser = await openBrowserPreview(`http://${settings['liveServer.settings.host'] ?? 'localhost'}:${settings['liveServer.settings.port']}/deifa/`)

		browser.once('disconnected', () => vscode.commands.executeCommand('extension.liveServer.goOffline'))
	}))

	async function exportPDF(doubleSided: boolean, manualPrint: boolean) {
		const { workspaceUri } = await setupDirectory()

		if (!workspaceUri)
			return

		if (!manualPrint) {
			vscode.window.withProgress({
				title: `PDF Export (${doubleSided ? 'Double-Sided' : 'Single-Sided'})`,
				cancellable: true,
				location: vscode.ProgressLocation.Notification
			}, (progress, token) => {
				let firstCall = true
				progress.report({ message: 'Starting Engine', increment: 0 })
				return new Promise<void>(async resolve => {
					try {
						const res = await renderPDF(workspaceUri.fsPath, doubleSided, manualPrint, (did, cancel) => {
							if (firstCall) {
								firstCall = false
								token.onCancellationRequested(() => {
									progress.report({ message: 'Cancelling' })
									cancel()
								})
							}

							if (did === 'start') {
								progress.report({ message: 'Loading Document (1/3)', increment: 5 })
							}
							if (did === 'load') {
								progress.report({ message: 'Rendering Document (2/3)', increment: 25 })
							}
							else if (did === 'render') {
								progress.report({ message: 'Exporting Document (3/3)', increment: 35 })
							}
							else if (did === 'export') {
								progress.report({ message: 'Finished', increment: 35 })
							}
						})

						if (res === -1) {
							vscode.window.showInformationMessage(`PDF Export (${doubleSided ? 'Double-Sided' : 'Single-Sided'}) was cancelled!`)
							resolve()
							return
						}
						else if (res !== 0) {
							resolve()
							vscode.window.showErrorMessage(`PDF Export Failed! (${res})`)
						}
						else {
							resolve()
							vscode.window.showInformationMessage(`Successfully exported ${doubleSided ? 'Double-Sided' : 'Single-Sided'} PDF`)
						}

					} catch (error) {
						vscode.window.showErrorMessage(String(error))
						resolve()
					}
				})
			})

		}
		else
			return renderPDF(workspaceUri.fsPath, doubleSided, manualPrint)
	}

	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.print-single', () => exportPDF(false, false)))
	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.print-double', () => exportPDF(true, false)))
	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.manual-single', () => exportPDF(false, true)))
	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.manual-double', () => exportPDF(true, true)))
}

export function deactivate() {
	vscode.commands.executeCommand('extension.liveServer.goOffline')
}
